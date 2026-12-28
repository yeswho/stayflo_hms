import type { TestDb } from '@tests/support/db';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectChannel, refreshChannelCatalog, saveChannelMapping, setChannelStatus, simulateChannelBooking } from '@/features/channels/actions';
import { fakeBooking, wipeFakeChannel } from '@/features/channels/providers/fake';
import { pullBookings } from '@/features/channels/service/bookings';
import { listConnections } from '@/features/channels/service/connections';
import { channelAlerts } from '@/features/channels/service/health';
import { runReport } from '@/features/reports/service/reports';
import { cancelReservation, createReservation } from '@/features/reservations/actions';
import { channelBooking, channelConnection, channelSyncLog, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, reservationNight, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { HANDLERS } from '@/workers/registry';
import { runJob } from '@/workers/runJob';

// What a GM and accounts see of the channels (Unit 9.5, FR-21.6): each connection's health, alerts past
// their thresholds (a fake clock), production by channel and the month's reconciliation, in minor units.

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

describe('Channel health, alerts and reports (Unit 9.5)', () => {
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

  const MIN = 60_000;
  const later = (ms: number) => new Date(Date.now() + ms);
  const report = (name: 'channel_production' | 'channel_reconciliation', from: string, to: string) =>
    tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: name, from, to }));
  const days = (from: number, prices: string[]) => Object.fromEntries(prices.map((price, i) => [night(from + i), price]));
  /** An OTA booking of Deluxe from night `from`, one price a night. */
  const otaBooking = (bookingId: string, ota: string, from: number, prices: string[], commission: string, status: 'new' | 'cancelled' = 'new', room = 'fake-dbl') => revision(bookingId, status, {
    ota_name: ota,
    ota_reservation_code: `${ota.slice(0, 3).toUpperCase()}-${bookingId}`,
    arrival_date: night(from),
    departure_date: night(from + prices.length),
    amount: prices.reduce((sum, p) => sum + Number(p), 0).toFixed(2),
    ota_commission: commission,
  }, [{ booking_room_id: 'r1', room_type_id: room, rate_plan_id: `${room}-bar`, checkin_date: night(from), checkout_date: night(from + prices.length), days: days(from, prices), occupancy: { adults: 2, children: 0, infants: 0 } }]);
  const guestId = async () => (await systemTransaction(db(), tx => tx.insert(guest).values({ orgId: ORG, firstName: 'Hari', lastName: 'Karki' }).returning({ id: guest.id })))[0]!.id;
  const bookByPhone = async (typeId: string, from: number, nights: number) => must(createReservation, { guestId: await guestId(), roomTypeId: typeId, ratePlanId: ids.bar, arrival: night(from), departure: night(from + nights), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });
  const byCode = async (code: string) => (await db().select().from(reservation).where(eq(reservation.channelRef, code)))[0]!;

  afterEach(() => {
    vi.useRealTimers();
  });

  it('production by channel: nights in range by source and OTA, commission shared by price', async () => {
    fakeBooking(PARTNER, otaBooking('b1', 'Booking.com', 1, ['5500.00', '5500.00'], '1650.00'));
    fakeBooking(PARTNER, otaBooking('b2', 'Agoda', 2, ['6000.00', '6000.00', '6000.00'], '2700.00'));
    await pull();
    await bookByPhone(ids.ste, 1, 2);
    const cancelled = await bookByPhone(ids.ste, 4, 2);
    await must(cancelReservation, { id: cancelled.id, version: 1, reason: 'Plans changed', waiveFee: true });

    expect((await byCode('BOO-b1')).channel).toBe('Booking.com');

    const table = await report('channel_production', night(0), night(3));

    // Agoda's third night (night 4) is outside the range: 2 of its 3 nights, so 2/3 of its commission
    expect(table.rows).toEqual([
      { source: 'phone', channel: null, room_nights: 2, revenue: '4000000', adr: '2000000', commission: '0', net: '4000000' },
      { source: 'ota', channel: 'Agoda', room_nights: 2, revenue: '1200000', adr: '600000', commission: '180000', net: '1020000' },
      { source: 'ota', channel: 'Booking.com', room_nights: 2, revenue: '1100000', adr: '550000', commission: '165000', net: '935000' },
    ]);
    expect(table.totals).toEqual({ room_nights: 6, revenue: '6300000', adr: '1050000', commission: '345000', net: '5955000' });
  });

  it('reconciliation flags each kind of mismatch, mismatches first', async () => {
    fakeBooking(PARTNER, otaBooking('ok', 'Booking.com', 1, ['5500.00', '5500.00'], '1650.00'));
    fakeBooking(PARTNER, otaBooking('price', 'Booking.com', 2, ['6000.00'], '900.00'));
    fakeBooking(PARTNER, otaBooking('gone', 'Agoda', 3, ['7000.00'], '1050.00'));
    fakeBooking(PARTNER, otaBooking('kept', 'Agoda', 4, ['7000.00'], '1050.00'));
    // Mapped to no room type: it waits for staff, so StayFlo holds nothing for it
    fakeBooking(PARTNER, otaBooking('lost', 'Expedia', 5, ['8000.00'], '1200.00', 'new', 'fake-twn'));
    await pull();
    // StayFlo's price for the night was changed by hand
    const priced = await byCode('BOO-price');
    await systemTransaction(db(), tx => tx.update(reservationNight).set({ amountMinor: 5_000_00n }).where(eq(reservationNight.reservationId, priced.id)));
    const gone = await byCode('AGO-gone');
    await must(cancelReservation, { id: gone.id, version: gone.version, reason: 'Guest called', waiveFee: true });
    fakeBooking(PARTNER, otaBooking('kept', 'Agoda', 4, ['7000.00'], '1050.00', 'cancelled'));
    await pull();
    // The OTA's cancellation reached StayFlo, but someone reinstated the room: StayFlo still holds it
    await systemTransaction(db(), tx => tx.update(reservation).set({ status: 'confirmed', cancelledAt: null, cancellationFeeMinor: null }).where(eq(reservation.channelRef, 'AGO-kept')));
    // Typed in by hand as an OTA booking: no channel sent it
    const typed = await bookByPhone(ids.ste, 6, 1);
    await systemTransaction(db(), tx => tx.update(reservation).set({ source: 'ota', channelRef: 'EXP-77' }).where(eq(reservation.id, typed.id)));

    const table = await report('channel_reconciliation', night(0), night(9));
    const flags = table.rows.map(row => [row.ota_code, row.flag, row.ota_amount, row.stayflo_amount, row.difference]);

    expect(flags).toEqual([
      ['BOO-price', 'price_difference', '600000', '500000', '-100000'],
      ['AGO-gone', 'cancelled_in_stayflo', '700000', '0', '-700000'],
      ['AGO-kept', 'cancelled_on_ota', '0', '700000', '700000'],
      ['EXP-lost', 'missing', '800000', '0', '-800000'],
      ['EXP-77', 'not_from_channel', null, '2000000', null],
      ['BOO-ok', 'ok', '1100000', '1100000', '0'],
    ]);
    expect(table.rows.find(row => row.ota_code === 'AGO-gone')).toMatchObject({ ota_status: 'booked', stayflo_status: 'cancelled', confirmation: gone.confirmationNo });
    expect(table.rows.find(row => row.ota_code === 'AGO-kept')).toMatchObject({ ota_status: 'cancelled', stayflo_status: 'confirmed', commission: '0' });
    expect(table.rows.find(row => row.ota_code === 'EXP-lost')).toMatchObject({ stayflo_status: 'none', confirmation: null });
    // The hand-typed booking has no OTA side, so it counts in StayFlo's total but not in the difference
    expect(table.totals).toMatchObject({ ota_amount: '3200000', stayflo_amount: '4300000', difference: '-900000' });
  });

  it('error_since is kept by the database: set on entering error, kept while failing, cleared after', async () => {
    const since = async () => (await db().select({ at: channelConnection.errorSince }).from(channelConnection))[0]!.at;
    const set = (values: Partial<typeof channelConnection.$inferInsert>) => systemTransaction(db(), tx => tx.update(channelConnection).set(values).where(eq(channelConnection.id, ids.connection)));

    expect(await since()).toBeNull();

    await set({ status: 'error', lastError: 'unavailable' });
    const first = await since();

    expect(first).toBeInstanceOf(Date);

    await set({ status: 'error', lastError: 'unauthorized' });

    expect(await since()).toEqual(first);

    await set({ status: 'active', lastError: null });

    expect(await since()).toBeNull();
  });

  it('alerts a connection failing over 15 minutes and a booking waiting over 30, once each', async () => {
    fakeBooking(PARTNER, otaBooking('lost', 'Expedia', 5, ['8000.00'], '1200.00', 'new', 'fake-twn'));
    await pull();
    await systemTransaction(db(), tx => tx.update(channelConnection).set({ status: 'error', lastError: 'unavailable' }).where(eq(channelConnection.id, ids.connection)));
    const alerts = (at: Date) => systemTransaction(db(), tx => channelAlerts(tx, at));

    expect(await alerts(later(14 * MIN))).toMatchObject({ failing: [], waiting: [] });

    const at16 = await alerts(later(16 * MIN));

    expect(at16.failing).toEqual([expect.objectContaining({ connectionId: ids.connection, provider: 'fake', lastError: 'unavailable', propertySlug: 'pokhara', orgName: 'Lakeside' })]);
    expect(at16.waiting).toEqual([]);

    const at31 = await alerts(later(31 * MIN));

    expect(at31.waiting).toEqual([expect.objectContaining({ otaName: 'Expedia', otaCode: 'EXP-lost', reason: 'unmapped_room' })]);

    // Another tenant's property doesn't see this one's alerts
    expect(await tenantTransaction(db(), { orgId: 'org_other' }, tx => channelAlerts(tx, later(31 * MIN), { orgId: 'org_other', propertyId: ids.property }))).toEqual({ failing: [], waiting: [] });

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(later(31 * MIN));
    const job = () => systemTransaction(db(), tx => HANDLERS['channel.alerts']({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(await job()).toEqual({ failing: 1, waiting: 1 });

    await job();
    const notices = await systemTransaction(db(), tx => tx.select().from(outbox).where(eq(outbox.topic, 'notification')).orderBy(asc(outbox.createdAt)));

    expect(notices.map(n => [n.orgId, (n.payload as { kind: string }).kind])).toEqual([[ORG, 'channel_failing'], [ORG, 'channel_booking_waiting']]);
    expect(notices[0]!.payload).toMatchObject({ propertyId: ids.property, audience: 'general_manager', refId: ids.connection });
  });

  it('health: last good push and pull, refusals in 24 hours and bookings waiting', async () => {
    fakeBooking(PARTNER, otaBooking('lost', 'Expedia', 5, ['8000.00'], '1200.00', 'new', 'fake-twn'));
    await pull();
    const log = (hoursAgo: number, values: Partial<typeof channelSyncLog.$inferInsert> = {}) =>
      ({ orgId: ORG, propertyId: ids.property, connectionId: ids.connection, startedAt: new Date(Date.now() - hoursAgo * 3_600_000), durationMs: 200, dirtyRows: 1, items: 4, ...values });
    await systemTransaction(db(), tx => tx.delete(channelSyncLog));
    await systemTransaction(db(), tx => tx.insert(channelSyncLog).values([
      log(30, { rejected: 3 }),
      log(3),
      log(2, { rejected: 2, rejections: [{ code: 'fake-dbl-bar', date: night(1), reason: 'Rate below minimum' }] }),
      log(1, { error: 'unavailable', items: 0 }),
    ]));

    const [connection] = await tenantTransaction(db(), scope(), tx => listConnections(tx, scope()));

    expect(connection!.health).toMatchObject({ rejectedDay: 2, failedDay: 1, attention: 1, errorSince: null });
    // The push 2 hours ago went through, with refusals: still the last good one
    expect(new Date(connection!.health.lastPushOkAt!).getTime()).toBeCloseTo(Date.now() - 2 * 3_600_000, -4);
    expect(connection!.health.lastPullAt).not.toBeNull();
  });

  it('simulates a booking on the fake channel, which the worker books with its OTA badge', async () => {
    const sent = await must(simulateChannelBooking, { connectionId: ids.connection });
    await drain();

    const booked = await byCode(sent.otaCode);

    expect(booked).toMatchObject({ source: 'ota', channel: 'Booking.com', arrival: night(1), departure: night(3) });
    expect((await db().select().from(channelBooking))[0]).toMatchObject({ status: 'applied', otaCode: sent.otaCode });

    as('user_fd');

    expect(await call(simulateChannelBooking, { connectionId: ids.connection })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
