import type { TestDb } from '@tests/support/db';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookChannelBookingAs, connectChannel, overbookChannelBooking, refreshChannelCatalog, rejectChannelBooking, retryChannelBooking, revealChannelGuest, saveChannelMapping, setChannelStatus } from '@/features/channels/actions';
import { fakeBooking, fakeChannelState, wipeFakeChannel } from '@/features/channels/providers/fake';
import { pullBookings } from '@/features/channels/service/bookings';
import { ensureWebhook, receiveWebhook } from '@/features/channels/service/webhooks';
import { auditLog, channelBooking, channelBookingRoom, channelConnection, companyAccount, folio, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, reservationNight, roomType, roomTypeInventory, routingRule } from '@/models/Schema';
import { systemContext } from '@/server/systemContext';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { HANDLERS } from '@/workers/registry';
import { runJob } from '@/workers/runJob';

// OTA bookings in, end to end against the fake channel (Unit 9.4, ARCHITECTURE §7.5): stored once and
// encrypted, acknowledged, applied in order through the reservation services, never oversold, and resolved
// by staff when they don't fit.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_lakeside';
const TODAY = '2026-12-07';
const NIGHTS = 10;
const PARTNER = 'fake-demo';
const TOPICS = ['channel.pull', 'channel.ack', 'channel.apply'];

describe('OTA bookings in (Unit 9.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { property: '', dlx: '', ste: '', bar: '', connection: '' };
  const scope = () => ({ orgId: ORG, propertyId: ids.property });
  const night = (n: number) => addDays(TODAY, n);
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = async (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input });
  const must = async (fn: unknown, input: object) => {
    const result = await call(fn, input);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    return result.data;
  };

  /** Runs queued booking jobs as the worker would (relay → runJob) until none is left. */
  const drain = async () => {
    for (let round = 0; round < 50; round++) {
      const rows = await systemTransaction(db(), tx => tx.select().from(outbox).where(and(inArray(outbox.topic, TOPICS), isNull(outbox.dispatchedAt))).orderBy(asc(outbox.createdAt)));
      if (rows.length === 0) {
        return;
      }
      for (const row of rows) {
        await systemTransaction(db(), tx => tx.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)));
        await runJob(db(), { id: row.id, topic: row.topic, orgId: row.orgId, payload: row.payload, maxAttempts: 3 }, HANDLERS[row.topic as keyof typeof HANDLERS] as JobHandler);
      }
    }
    throw new Error('the booking jobs kept queueing');
  };
  const pull = async () => {
    await tenantTransaction(db(), scope(), tx => pullBookings(tx, scope(), ids.connection));
    await drain();
  };

  let seq = 0;
  /** A Channex-shaped booking revision: one Deluxe room, two nights from night `from`, 5,500.00 a night. */
  const revision = (bookingId: string, status: 'new' | 'modified' | 'cancelled', extra: Record<string, unknown> = {}, rooms?: object[]) => ({
    booking_id: bookingId,
    status,
    ota_name: 'Booking.com',
    ota_reservation_code: `BDC-${bookingId}`,
    arrival_date: night(1),
    departure_date: night(3),
    amount: '11000.00',
    currency: 'NPR',
    ota_commission: '1650.00',
    payment_collect: 'property',
    notes: 'Late arrival',
    inserted_at: `2026-12-07T10:00:${String(seq++).padStart(2, '0')}.000000`,
    customer: { name: 'Mira', surname: 'Shah', mail: 'Mira.Shah@example.com', phone: '9812345678', country: 'NP' },
    guarantee: null,
    rooms: rooms ?? [{ booking_room_id: 'r1', room_type_id: 'fake-dbl', rate_plan_id: 'fake-dbl-bar', checkin_date: night(1), checkout_date: night(3), days: { [night(1)]: '5500.00', [night(2)]: '5500.00' }, occupancy: { adults: 2, children: 0, infants: 0 } }],
    ...extra,
  });
  const reservationsOf = () => db().select().from(reservation).orderBy(asc(reservation.createdAt));
  const queue = () => db().select().from(channelBooking).orderBy(asc(channelBooking.receivedAt));
  const sold = async (typeId: string, n: number) => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(and(eq(roomTypeInventory.roomTypeId, typeId), eq(roomTypeInventory.stayDate, night(n)))))[0]!.sold;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    wipeFakeChannel(PARTNER);
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Lakeside', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.property = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.property, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.property, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      const [dlx, ste] = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.property, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
        { orgId: ORG, propertyId: ids.property, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
      ]).returning({ id: roomType.id });
      Object.assign(ids, { dlx: dlx!.id, ste: ste!.id });
      await tx.insert(roomTypeInventory).values(Array.from({ length: NIGHTS }, (_, i) => [
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.dlx, stayDate: night(i), physical: 2 },
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.ste, stayDate: night(i), physical: 1 },
      ]).flat());
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.property, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = bar!.id;
      await tx.insert(ratePrice).values(Array.from({ length: NIGHTS }, (_, i) => [
        { orgId: ORG, propertyId: ids.property, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: night(i), amountMinor: 10_000_00n },
        { orgId: ORG, propertyId: ids.property, ratePlanId: ids.bar, roomTypeId: ids.ste, stayDate: night(i), amountMinor: 20_000_00n },
      ]).flat());
    });
    as('user_gm');
    ids.connection = (await must(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: PARTNER, apiKey: '' })).id;
    await must(refreshChannelCatalog, { connectionId: ids.connection });
    await must(saveChannelMapping, {
      connectionId: ids.connection,
      rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-twn', roomTypeId: null }, { channelRoomCode: 'fake-ste', roomTypeId: ids.ste }],
      rates: [
        { channelRateCode: 'fake-dbl-bar', ratePlanId: ids.bar, occupancy: 2, markupBps: 0, active: true },
        { channelRateCode: 'fake-ste-bar', ratePlanId: ids.bar, occupancy: 2, markupBps: 0, active: true },
      ],
    });
    await must(setChannelStatus, { connectionId: ids.connection, status: 'active' });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('a new booking is stored encrypted, acknowledged and booked at the OTA price, as the system', async () => {
    fakeBooking(PARTNER, revision('b1', 'new'));
    await pull();

    const [stored] = await queue();

    expect(stored).toMatchObject({ status: 'applied', kind: 'new', otaName: 'Booking.com', otaCode: 'BDC-b1', guestName: 'Mira Shah', amountMinor: 11_000_00n, commissionMinor: 1_650_00n, rooms: 1 });
    expect(stored!.ackedAt).not.toBeNull();
    expect(stored!.payloadCiphertext).not.toContain('example.com');
    expect(fakeChannelState(PARTNER).bookings.every(b => b.acked)).toBe(true);

    const [booked] = await reservationsOf();

    expect(booked).toMatchObject({ source: 'ota', channelRef: 'BDC-b1', roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: night(1), departure: night(3), adults: 2, guarantee: 'none', specialRequests: 'Late arrival', rateOverrideReason: 'OTA price' });
    expect((await db().select({ amount: reservationNight.amountMinor }).from(reservationNight)).map(n => n.amount)).toEqual([5_500_00n, 5_500_00n]);
    expect([await sold(ids.dlx, 1), await sold(ids.dlx, 2)]).toEqual([1, 1]);
    expect(await db().select({ email: guest.email, phone: guest.phone }).from(guest)).toEqual([{ email: 'mira.shah@example.com', phone: '+9779812345678' }]);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.create'));

    expect(entry).toMatchObject({ actorType: 'system', actorUserId: 'system', reason: 'OTA price' });
    expect(entry!.after).toMatchObject({ source: 'ota', channelRef: 'BDC-b1' });
  });

  it('a revision that arrives twice is stored and booked once; a returning guest is matched by phone', async () => {
    await systemTransaction(db(), tx => tx.insert(guest).values({ orgId: ORG, firstName: 'Mira', lastName: 'Shah', phone: '+9779812345678' }));
    const id = fakeBooking(PARTNER, revision('b1', 'new'));
    // The webhook's pull and the poll read the feed before either acknowledged it
    await tenantTransaction(db(), scope(), tx => pullBookings(tx, scope(), ids.connection));
    await tenantTransaction(db(), scope(), tx => pullBookings(tx, scope(), ids.connection));
    await drain();

    expect((await queue()).map(r => r.revisionId)).toEqual([id]);
    expect(await reservationsOf()).toHaveLength(1);
    expect(await db().select().from(guest)).toHaveLength(1);
  });

  it('modifications and cancellations apply in order to the same reservation; the OTA keeps its fee', async () => {
    fakeBooking(PARTNER, revision('b1', 'new'));
    await pull();
    const [first] = await reservationsOf();

    // One night longer, at a new price
    fakeBooking(PARTNER, revision('b1', 'modified', { departure_date: night(4) }, [{ booking_room_id: 'r1', room_type_id: 'fake-dbl', rate_plan_id: 'fake-dbl-bar', checkin_date: night(1), checkout_date: night(4), days: { [night(1)]: '6000.00', [night(2)]: '6000.00', [night(3)]: '6000.00' }, occupancy: { adults: 2 } }]));
    await pull();
    const [changed] = await reservationsOf();

    expect(changed).toMatchObject({ id: first!.id, departure: night(4), version: 2 });
    expect((await db().select({ amount: reservationNight.amountMinor }).from(reservationNight)).map(n => n.amount)).toEqual([6_000_00n, 6_000_00n, 6_000_00n]);

    fakeBooking(PARTNER, revision('b1', 'cancelled'));
    await pull();
    const [cancelled] = await reservationsOf();

    expect(cancelled).toMatchObject({ id: first!.id, status: 'cancelled', cancellationFeeMinor: 0n });
    expect([await sold(ids.dlx, 1), await sold(ids.dlx, 3)]).toEqual([0, 0]);
    expect((await queue()).map(r => r.status)).toEqual(['applied', 'applied', 'applied']);
  });

  it('revisions pulled together apply oldest first; a cancellation supersedes a booking still waiting', async () => {
    fakeBooking(PARTNER, revision('b1', 'new'));
    fakeBooking(PARTNER, revision('b1', 'modified', { departure_date: night(2) }, [{ booking_room_id: 'r1', room_type_id: 'fake-dbl', rate_plan_id: 'fake-dbl-bar', checkin_date: night(1), checkout_date: night(2), days: { [night(1)]: '5000.00' }, occupancy: { adults: 1 } }]));
    await pull();

    expect(await reservationsOf()).toMatchObject([{ departure: night(2), adults: 1 }]);

    // A booking that couldn't be applied, then cancelled on the OTA: nothing left to do
    fakeBooking(PARTNER, revision('b2', 'new', {}, [{ booking_room_id: 'r1', room_type_id: 'fake-twn', rate_plan_id: 'fake-twn-bar', checkin_date: night(1), checkout_date: night(3) }]));
    await pull();
    fakeBooking(PARTNER, revision('b2', 'cancelled'));
    await pull();

    expect((await queue()).filter(r => r.bookingId === 'b2').map(r => [r.status, r.reason])).toEqual([['superseded', 'unmapped_room'], ['applied', null]]);
  });

  it('never oversells: a sold-out booking waits with nothing taken; an overbook resolve raises the allowance and books it', async () => {
    await systemTransaction(db(), tx => tx.update(roomTypeInventory).set({ sold: 2 }).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), eq(roomTypeInventory.stayDate, night(2)))));
    fakeBooking(PARTNER, revision('b1', 'new'));
    await pull();
    const [waiting] = await queue();

    expect(waiting).toMatchObject({ status: 'needs_attention', reason: 'sold_out' });
    expect(await reservationsOf()).toEqual([]);
    expect([await sold(ids.dlx, 1), await sold(ids.dlx, 2)]).toEqual([0, 2]);
    expect(await db().select().from(guest)).toEqual([]);

    // The front desk may retry, but not overbook
    as('user_fd');

    expect(await call(retryChannelBooking, { id: waiting!.id })).toMatchObject({ ok: true, data: { status: 'needs_attention', reason: 'sold_out' } });
    expect(await call(overbookChannelBooking, { id: waiting!.id, reason: 'VIP guest, walk one' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect(await call(overbookChannelBooking, { id: waiting!.id, reason: 'VIP guest, walk one' })).toMatchObject({ ok: true, data: { status: 'applied' } });
    expect(await db().select({ night: roomTypeInventory.stayDate, allowance: roomTypeInventory.overbookAllowance, sold: roomTypeInventory.sold }).from(roomTypeInventory).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), inArray(roomTypeInventory.stayDate, [night(1), night(2)]))).orderBy(roomTypeInventory.stayDate))
      .toEqual([{ night: night(1), allowance: 0, sold: 1 }, { night: night(2), allowance: 1, sold: 3 }]);
    expect(await queue()).toMatchObject([{ status: 'applied', resolvedBy: 'user_gm', resolution: 'overbook' }]);
    expect(await db().select({ actor: auditLog.actorUserId, reason: auditLog.reason }).from(auditLog).where(eq(auditLog.action, 'inventory.overbook'))).toEqual([{ actor: 'user_gm', reason: 'VIP guest, walk one' }]);

    const [booked] = await reservationsOf();

    expect(booked).toMatchObject({ source: 'ota', createdBy: 'user_gm' });
  });

  it('an unmapped room waits; staff book it as another room type at the OTA price, or decline it', async () => {
    fakeBooking(PARTNER, revision('b1', 'new', {}, [{ booking_room_id: 'r1', room_type_id: 'fake-twn', rate_plan_id: 'fake-twn-bar', checkin_date: night(1), checkout_date: night(2), days: { [night(1)]: '4000.00' }, occupancy: { adults: 2 } }]));
    fakeBooking(PARTNER, revision('b2', 'new', {}, [{ booking_room_id: 'r1', room_type_id: 'fake-twn', rate_plan_id: 'fake-twn-bar', checkin_date: night(1), checkout_date: night(2) }]));
    await pull();
    const [one, two] = await queue();

    expect([one!.reason, two!.reason]).toEqual(['unmapped_room', 'unmapped_room']);
    expect(await call(bookChannelBookingAs, { id: one!.id, roomTypeId: ids.ste, ratePlanId: ids.bar })).toMatchObject({ ok: true, data: { status: 'applied' } });
    expect(await reservationsOf()).toMatchObject([{ roomTypeId: ids.ste, source: 'ota' }]);
    expect((await db().select({ amount: reservationNight.amountMinor }).from(reservationNight))[0]!.amount).toBe(4_000_00n);

    expect(await call(rejectChannelBooking, { id: two!.id, reason: 'Twin rooms closed for works' })).toMatchObject({ ok: true, data: { status: 'rejected' } });
    expect(await call(retryChannelBooking, { id: two!.id })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('a prepaid booking bills the room to the OTA on window 2', async () => {
    fakeBooking(PARTNER, revision('b1', 'new', { payment_collect: 'ota' }));
    await pull();
    const [booked] = await reservationsOf();

    expect(booked).toMatchObject({ guarantee: 'company' });
    expect(await db().select({ windowNo: folio.windowNo, payee: folio.payeeName, type: folio.payeeType }).from(folio).where(eq(folio.reservationId, booked!.id)).orderBy(folio.windowNo))
      .toEqual([{ windowNo: 1, payee: 'Mira Shah', type: 'guest' }, { windowNo: 2, payee: 'Booking.com', type: 'company' }]);
    expect(await db().select({ category: routingRule.matchCategory }).from(routingRule)).toEqual([{ category: 'room' }]);

    // Window 2 settles in the city ledger under the OTA's company account (Unit 11.3), made once
    const ota = await db().select({ id: companyAccount.id, kind: companyAccount.kind, name: companyAccount.name }).from(companyAccount);

    expect(ota).toEqual([{ id: expect.any(String), kind: 'ota', name: 'Booking.com' }]);
    expect((await db().select({ account: folio.companyAccountId }).from(folio).where(and(eq(folio.reservationId, booked!.id), eq(folio.windowNo, 2))))[0]).toEqual({ account: ota[0]!.id });
  });

  it('another currency or an unreadable revision waits for a person', async () => {
    fakeBooking(PARTNER, revision('b1', 'new', { currency: 'USD' }));
    fakeBooking(PARTNER, { booking_id: 'b2', status: 'new', rooms: 'oops' });
    await pull();

    expect((await queue()).map(r => r.reason)).toEqual(['currency_mismatch', 'unreadable']);
    expect(await reservationsOf()).toEqual([]);
  });

  it('the guest\'s contact shows only with guest.pii.read, and each view is audited', async () => {
    fakeBooking(PARTNER, revision('b1', 'new'));
    await pull();
    const [stored] = await queue();

    expect(await call(revealChannelGuest, { id: stored!.id })).toMatchObject({ ok: true, data: { email: 'mira.shah@example.com', phone: '9812345678', notes: 'Late arrival', card: null } });
    expect(await db().select({ actor: auditLog.actorUserId }).from(auditLog).where(eq(auditLog.action, 'channel_booking.reveal'))).toEqual([{ actor: 'user_gm' }]);

    await systemTransaction(db(), tx => tx.update(propertyMember).set({ role: 'hk_supervisor' }).where(eq(propertyMember.userId, 'user_gm')));

    expect(await call(revealChannelGuest, { id: stored!.id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('the webhook needs the connection\'s secret, and then only queues a pull', async () => {
    const connection = async () => (await db().select().from(channelConnection).where(eq(channelConnection.id, ids.connection)))[0]!;
    const before = await connection();
    await tenantTransaction(db(), scope(), async tx => ensureWebhook(tx, await systemContext(tx, scope()), before, 'https://app.example'));
    const target = fakeChannelState(PARTNER).webhook!;

    expect(target.callbackUrl).toBe(`https://app.example/api/webhooks/channels/fake?o=${ORG}&c=${ids.connection}`);
    expect((await connection()).webhookId).toBe(`fake-webhook-${PARTNER}`);

    const hook = (secret: string | null, connectionId = ids.connection) => tenantTransaction(db(), { orgId: ORG }, tx => receiveWebhook(tx, ORG, connectionId, 'fake', secret));

    expect(await hook('wrong')).toBe('invalid_secret');
    expect(await hook(null)).toBe('invalid_secret');
    expect(await hook(target.secret, crypto.randomUUID())).toBe('unknown_connection');
    expect(await hook(target.secret)).toBe('queued');
    expect(await db().select({ topic: outbox.topic }).from(outbox).where(eq(outbox.topic, 'channel.pull'))).toHaveLength(1);
    expect(await db().select().from(channelBookingRoom)).toEqual([]);
  });
});
