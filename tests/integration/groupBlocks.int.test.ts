import type { TestDb } from '@tests/support/db';
import type { EmailMessage } from '@/features/notifications/providers/types';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendGroupDepositReminder } from '@/features/notifications';
import { setEmailProvider } from '@/features/notifications/providers';
import { cancelReservation, changeDeparture, createGroupBlock, createReservation, modifyReservation, pickUpReservation, releaseGroupBlock, saveGroupDeposits, updateGroupBlock } from '@/features/reservations/actions';
import { getGroupBlock, getGroupBlocks } from '@/features/reservations/groupQueries';
import { groupBlockRelease, groupBlockSweep } from '@/features/reservations/jobs';
import { groupBlock, groupBlockDeposit, groupBlockNight, reservation, reservationNight } from '@/features/reservations/schema';
import { depositReminderIn, markDepositsReminded } from '@/features/reservations/service/reminders';
import { auditLog, folio, folioPosting, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/libs/WorkerEnv', () => ({ loadWorkerEnv: () => ({ EMAIL_PROVIDER: 'log', EMAIL_FROM: 'StayFlo <bookings@stayflo.test>' }) }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
const as = (userId: string) => {
  h.session = { userId, orgId: ORG, orgRole: 'org:member' };
};

type Result = { ok: boolean; data?: any; error?: any };

describe('group blocks (Unit 12.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', ste: '', bar: '', asha: '', bikash: '' };
  const call = <I>(fn: (c: { propertySlug: string; propertyId: string; idempotencyKey: string; input: I }) => Promise<unknown>, input: I) =>
    fn({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input }) as Promise<Result>;
  const ctx = () => ({ scope: 'property' as const, orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', orgRole: 'org:member' as const, role: 'front_office_manager' as const, impersonatorUserId: null, grants: [], requestId: 'r', propertySlug: 'pokhara', propertyName: 'Pokhara', timezone: 'Asia/Kathmandu', currency: 'NPR', businessDate: TODAY, fiscalCalendar: 'nepal' as const, country: 'NP' });

  // A wedding: 3 deluxe and 1 suite on nights 3 and 4, released after day 1, at 4,000 and 6,000
  const wedding = (extra: object = {}) => ({
    name: 'Sharma wedding',
    ratePlanId: ids.bar,
    arrival: day(3),
    departure: day(5),
    releaseDate: day(1),
    contactName: 'Ram Sharma',
    contactEmail: 'ram@example.com',
    contactPhone: '',
    notes: '',
    rooms: [{ roomTypeId: ids.dlx, rate: '4000', counts: [3, 3] }, { roomTypeId: ids.ste, rate: '6000', counts: [1, 1] }],
    ...extra,
  });
  const block = async (extra: object = {}) => {
    as('user_fom');
    const result = await call(createGroupBlock, wedding(extra));

    expect(result).toMatchObject({ ok: true });

    return result.data.id as string;
  };
  const read = async (id: string) => (await db().select().from(groupBlock).where(eq(groupBlock.id, id)))[0]!;
  const pickUp = (blockId: string, extra: object = {}) => call(pickUpReservation, {
    blockId,
    guestId: ids.asha,
    roomTypeId: ids.dlx,
    arrival: day(3),
    departure: day(5),
    adults: 2,
    children: 0,
    source: 'email',
    guarantee: 'deposit',
    specialRequests: '',
    ...extra,
  });
  const soldOf = async (typeId: string) => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, typeId)).orderBy(roomTypeInventory.stayDate)).map(r => r.sold);
  const countsOf = async (blockId: string, typeId: string) => (await db()
    .select({ night: groupBlockNight.stayDate, held: groupBlockNight.held, picked: groupBlockNight.picked })
    .from(groupBlockNight)
    .where(and(eq(groupBlockNight.blockId, blockId), eq(groupBlockNight.roomTypeId, typeId)))
    .orderBy(groupBlockNight.stayDate)).map(n => [n.night, n.held, n.picked]);
  const stay = async (id: string) => (await db().select().from(reservation).where(eq(reservation.id, id)))[0]!;
  const nightsOf = async (id: string) => (await db().select({ night: reservationNight.stayDate, amount: reservationNight.amountMinor }).from(reservationNight).where(eq(reservationNight.reservationId, id)).orderBy(reservationNight.stayDate)).map(n => [n.night, n.amount]);

  /** Every inventory row sells the nights of reservations outside open blocks plus what the blocks hold. */
  const expectInventoryMatches = async () => {
    const counted = await db().execute(sql`
      select i.room_type_id, i.stay_date, i.sold,
        (select count(*)::int from reservation_night n join reservation r on r.id = n.reservation_id
          where r.room_type_id = i.room_type_id and n.stay_date = i.stay_date and r.status in ('confirmed', 'checked_in') and r.group_block_id is null)
        + (select coalesce(sum(g.held), 0)::int from group_block_night g where g.room_type_id = i.room_type_id and g.stay_date = i.stay_date) as expected
      from room_type_inventory i`);
    for (const row of (counted as unknown as { rows: { sold: number; expected: number }[] }).rows) {
      expect(row.sold).toBe(row.expected);
    }
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fom', 'user_fd'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
        { orgId: ORG, propertyId: ids.pokhara, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(t => t.code === 'DLX')!.id;
      ids.ste = types.find(t => t.code === 'STE')!.id;
      await tx.insert(roomTypeInventory).values(types.flatMap(t => Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: t.id, stayDate: day(i), physical: t.code === 'DLX' ? 4 : 2 }))));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(types.flatMap(t => Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: t.id, stayDate: day(i), amountMinor: 10_000_00n }))));
      const guests = await tx.insert(guest).values([{ orgId: ORG, firstName: 'Asha', lastName: 'Gurung' }, { orgId: ORG, firstName: 'Bikash', lastName: 'Rai' }]).returning({ id: guest.id, firstName: guest.firstName });
      ids.asha = guests.find(g => g.firstName === 'Asha')!.id;
      ids.bikash = guests.find(g => g.firstName === 'Bikash')!.id;
    });
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T06:15:00Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('holds rooms from sale with a house account for deposits, and tells the channel push', async () => {
    const id = await block();
    const row = await read(id);

    expect(row).toMatchObject({ name: 'Sharma wedding', status: 'open', contactEmail: 'ram@example.com', contactPhone: null, version: 1 });
    expect((await soldOf(ids.dlx)).slice(0, 6)).toEqual([0, 0, 0, 3, 3, 0]);
    expect((await soldOf(ids.ste)).slice(0, 6)).toEqual([0, 0, 0, 1, 1, 0]);

    const [account] = await db().select().from(folio).where(eq(folio.id, row.folioId));

    expect(account).toMatchObject({ reservationId: null, payeeName: 'Sharma wedding', status: 'open' });

    const pushes = await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'ari.changed'));

    expect(pushes.map(p => p.payload)).toEqual(expect.arrayContaining([
      expect.objectContaining({ roomTypeId: ids.dlx, from: day(3), to: day(4), availabilityOnly: true }),
      expect.objectContaining({ roomTypeId: ids.ste, from: day(3), to: day(4) }),
    ]));

    await expectInventoryMatches();
  });

  it('refuses what it can\'t hold: rooms beyond what is free (never the overbooking allowance), past dates, a front desk agent', async () => {
    await db().update(roomTypeInventory).set({ overbookAllowance: 5 }).where(eq(roomTypeInventory.roomTypeId, ids.ste));
    as('user_fom');

    expect(await call(createGroupBlock, wedding({ rooms: [{ roomTypeId: ids.ste, rate: '6000', counts: [1, 3] }] }))).toMatchObject({
      ok: false,
      error: { code: 'NO_AVAILABILITY', fieldErrors: { roomTypeId: [ids.ste], nights: [day(4)] } },
    });
    expect(await call(createGroupBlock, wedding({ releaseDate: day(-1) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { releaseDate: ['past'] } } });
    expect(await call(createGroupBlock, wedding({ releaseDate: day(3) }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await soldOf(ids.ste)).every(n => n === 0)).toBe(true);

    as('user_fd');

    expect(await call(createGroupBlock, wedding())).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('picks up named reservations from the block at the group\'s price, never more than it holds', async () => {
    const id = await block();
    as('user_fd');

    const first = await pickUp(id);

    expect(first).toMatchObject({ ok: true, data: { confirmationNo: expect.stringMatching(/^POK-/) } });
    expect(await stay(first.data.id)).toMatchObject({ groupBlockId: id, ratePlanId: ids.bar, status: 'confirmed', source: 'email' });
    expect(await nightsOf(first.data.id)).toEqual([[day(3), 4_000_00n], [day(4), 4_000_00n]]);
    // Picking up uses the block's rooms: nothing more is taken from sale
    expect((await soldOf(ids.dlx)).slice(3, 5)).toEqual([3, 3]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 3, 1], [day(4), 3, 0 + 1]]);

    expect((await pickUp(id, { guestId: ids.bikash })).ok).toBe(true);
    expect((await pickUp(id, { arrival: day(4) })).ok).toBe(true);
    // Night 4 is full (3 of 3); night 3 still has one
    expect(await pickUp(id)).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY', fieldErrors: { groupBlockId: ['full'], nights: [day(4)] } } });
    expect((await pickUp(id, { departure: day(4) })).ok).toBe(true);
    expect(await pickUp(id, { arrival: day(2) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { arrival: ['outside_block'] } } });
    expect(await pickUp(id, { roomTypeId: ids.ste, adults: 3 })).toMatchObject({ ok: false, error: { fieldErrors: { reasons: ['occupancy'] } } });

    const suite = await pickUp(id, { roomTypeId: ids.ste });

    expect(await nightsOf(suite.data.id)).toEqual([[day(3), 6_000_00n], [day(4), 6_000_00n]]);

    const [entry] = await db().select().from(auditLog).where(and(eq(auditLog.action, 'reservation.create'), eq(auditLog.entityId, suite.data.id)));

    expect(entry!.after).toMatchObject({ groupBlockId: id, total: '12000.00' });

    await expectInventoryMatches();
  });

  it('gives a cancelled or changed group reservation\'s nights back to the block while it\'s open', async () => {
    const id = await block();
    as('user_fom');
    const booked = await pickUp(id);
    const version = async () => (await stay(booked.data.id)).version;

    // Shortened to night 3: night 4 goes back to the block, not to sale
    expect((await call(modifyReservation, { id: booked.data.id, version: await version(), roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(3), departure: day(4), adults: 2, children: 0, guarantee: 'deposit', specialRequests: '', override: null })).ok).toBe(true);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 3, 1], [day(4), 3, 0]]);
    // To the suite, which the block holds; the plan stays the group's
    expect((await call(modifyReservation, { id: booked.data.id, version: await version(), roomTypeId: ids.ste, ratePlanId: ids.bar, arrival: day(3), departure: day(5), adults: 2, children: 0, guarantee: 'deposit', specialRequests: '', override: null })).ok).toBe(true);
    expect(await nightsOf(booked.data.id)).toEqual([[day(3), 6_000_00n], [day(4), 6_000_00n]]);
    expect(await countsOf(id, ids.ste)).toEqual([[day(3), 1, 1], [day(4), 1, 1]]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 3, 0], [day(4), 3, 0]]);

    expect((await call(cancelReservation, { id: booked.data.id, version: await version(), reason: 'Guest not coming', waiveFee: true })).ok).toBe(true);
    expect(await countsOf(id, ids.ste)).toEqual([[day(3), 1, 0], [day(4), 1, 0]]);
    expect((await soldOf(ids.ste)).slice(3, 5)).toEqual([1, 1]);

    await expectInventoryMatches();
  });

  it('changes what the block holds, never below what its reservations use', async () => {
    const id = await block();
    await pickUp(id);
    await pickUp(id, { guestId: ids.bikash });
    const edit = async (extra: object) => call(updateGroupBlock, { id, version: (await read(id)).version, ...wedding(), ...extra });

    expect(await edit({ rooms: [{ roomTypeId: ids.dlx, rate: '4000', counts: [1, 3] }, { roomTypeId: ids.ste, rate: '6000', counts: [1, 1] }] })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', fieldErrors: { rooms: ['below_picked'], nights: [day(3)] } },
    });
    // One more night, one more deluxe on night 4, no suite, a new price for later pick-ups
    expect((await edit({ departure: day(6), rooms: [{ roomTypeId: ids.dlx, rate: '4500', counts: [2, 4, 1] }] })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(3, 7)).toEqual([2, 4, 1, 0]);
    expect((await soldOf(ids.ste)).slice(3, 5)).toEqual([0, 0]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 2, 2], [day(4), 4, 2], [day(5), 1, 0]]);
    expect(await countsOf(id, ids.ste)).toEqual([]);

    const later = await pickUp(id, { arrival: day(4), departure: day(6) });

    expect(await nightsOf(later.data.id)).toEqual([[day(4), 4_500_00n], [day(5), 4_500_00n]]);
    expect(await call(updateGroupBlock, { id, version: 1, ...wedding() })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });

    await expectInventoryMatches();
  });

  it('releases the rooms nobody picked up, by hand or by the sweep the day after the release date, once', async () => {
    const id = await block();
    await pickUp(id);

    // Not yet: the release date (day 1) hasn't passed
    const sweep = () => systemTransaction(db(), tx => groupBlockSweep({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(await sweep()).toMatchObject({ released: 0 });

    await systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: day(2) }).where(eq(property.id, ids.pokhara)));

    expect(await sweep()).toMatchObject({ released: 1 });

    const [queued] = await db().select({ payload: outbox.payload, orgId: outbox.orgId }).from(outbox).where(eq(outbox.topic, 'group_block.release'));

    expect(queued).toMatchObject({ orgId: ORG, payload: { propertyId: ids.pokhara, blockId: id } });

    const run = () => tenantTransaction(db(), { orgId: ORG }, tx => groupBlockRelease({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, blockId: id }, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(await run()).toMatchObject({ released: true, roomNightsReturned: 6 });
    expect(await run()).toMatchObject({ released: false });
    expect(await read(id)).toMatchObject({ status: 'released', version: 2 });
    expect((await soldOf(ids.dlx)).slice(3, 5)).toEqual([1, 1]);
    expect((await soldOf(ids.ste)).slice(3, 5)).toEqual([0, 0]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 1, 1], [day(4), 1, 1]]);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'group_block.release'));

    expect(entry).toMatchObject({ actorType: 'system', after: { status: 'released', roomNightsReturned: 6, releaseDate: day(1) } });

    as('user_fom');

    expect(await call(releaseGroupBlock, { id, version: 2 })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['released'] } } });
    expect(await pickUp(id)).toMatchObject({ ok: false, error: { fieldErrors: { status: ['released'] } } });
    // Only the name, contact and notes change now
    expect((await call(updateGroupBlock, { id, version: 2, ...wedding({ name: 'Sharma–Thapa wedding' }) })).ok).toBe(true);
    expect(await call(updateGroupBlock, { id, version: 3, ...wedding({ releaseDate: day(2) }) })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['released'] } } });

    await expectInventoryMatches();
  });

  it('after release, a group stay takes extra nights from the hotel and gives cancelled ones back to it', async () => {
    const id = await block();
    as('user_fom');
    const first = await pickUp(id);
    const second = await pickUp(id, { guestId: ids.bikash });

    expect((await call(releaseGroupBlock, { id, version: 1 })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(3, 6)).toEqual([2, 2, 0]);

    // The guest is in the house on day 3 and stays one night longer, at the group's price
    await systemTransaction(db(), async (tx) => {
      await tx.update(property).set({ currentBusinessDate: day(3) }).where(eq(property.id, ids.pokhara));
      await tx.update(reservation).set({ status: 'checked_in', checkedInAt: new Date() }).where(eq(reservation.id, first.data.id));
    });

    expect((await call(changeDeparture, { id: first.data.id, version: (await stay(first.data.id)).version, departure: day(6), keepRate: null })).ok).toBe(true);
    expect(await nightsOf(first.data.id)).toEqual([[day(3), 4_000_00n], [day(4), 4_000_00n], [day(5), 4_000_00n]]);
    expect((await soldOf(ids.dlx)).slice(3, 6)).toEqual([2, 2, 1]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 2, 2], [day(4), 2, 2], [day(5), 1, 1]]);

    // A cancellation now (on the arrival day) gives both its nights to the hotel
    expect((await call(cancelReservation, { id: second.data.id, version: (await stay(second.data.id)).version, reason: 'Plans changed', waiveFee: true })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(3, 6)).toEqual([1, 1, 1]);
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 1, 1], [day(4), 1, 1], [day(5), 1, 1]]);

    await expectInventoryMatches();
  });

  it('keeps the deposit schedule against payments on the block\'s account, and reminds the contact once', async () => {
    const id = await block();
    const { folioId } = await read(id);
    as('user_fom');

    expect((await call(saveGroupDeposits, { blockId: id, version: 1, deposits: [{ dueDate: day(2), amount: '30000', label: 'Advance' }, { dueDate: day(-1), amount: '20000', label: '' }] })).ok).toBe(true);

    // 25,000 paid: the first deposit (due yesterday) and 5,000 of the second
    await systemTransaction(db(), tx => tx.insert(folioPosting).values({ orgId: ORG, propertyId: ids.pokhara, folioId, businessDate: TODAY, kind: 'payment', unitAmountMinor: 25_000_00n, amountMinor: -25_000_00n, currency: 'NPR', description: 'Deposit', createdBy: 'seed' }));
    const detail = await getGroupBlock(ctx(), id);

    expect(detail!.deposits).toMatchObject({
      lines: [
        { dueDate: day(-1), amount: '20000.00', paid: '20000.00', state: 'paid', label: null },
        { dueDate: day(2), amount: '30000.00', paid: '5000.00', state: 'part_paid', label: 'Advance' },
      ],
      scheduled: '50000.00',
      paid: '25000.00',
      outstanding: '25000.00',
      overdue: '0.00',
    });
    expect((await getGroupBlocks(ctx()))[0]).toMatchObject({ id, roomNightsHeld: 8, roomNightsPicked: 0, deposits: { scheduled: '50000.00', outstanding: '25000.00', overdue: null } });

    // The sweep queues a reminder for the deposit due within three days; the paid one is only marked
    const swept = await systemTransaction(db(), tx => groupBlockSweep({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(swept).toMatchObject({ reminded: 1 });

    const scope = { orgId: ORG, propertyId: ids.pokhara };
    const reminder = await tenantTransaction(db(), { orgId: ORG }, tx => depositReminderIn(tx, scope, id));
    // The worker's job: one email of what is still owed, sent once
    const sent: EmailMessage[] = [];
    setEmailProvider({ name: 'log', send: async (message) => {
      sent.push(message);
      return { id: `msg_${sent.length}` };
    } });
    const remind = () => tenantTransaction(db(), { orgId: ORG }, tx => sendGroupDepositReminder({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, blockId: id }, jobId: 'j', attempt: 1 } as never));

    expect(await remind()).toMatchObject({ sent: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'ram@example.com', subject: 'Deposit due for Sharma wedding at Pokhara', text: expect.stringContaining('Advance: NPR 25,000.00 by 9 Dec 2026') });
    expect(await remind()).toEqual({ skipped: 'paid' });
    expect(sent).toHaveLength(1);

    setEmailProvider(null);
    await tenantTransaction(db(), { orgId: ORG }, tx => tx.update(groupBlockDeposit).set({ remindedAt: null }));

    expect(reminder).toMatchObject({ to: 'ram@example.com', group: 'Sharma wedding', hotel: 'Pokhara', due: [{ dueDate: day(2), label: 'Advance', owedMinor: 25_000_00n }] });
    expect(reminder!.handled).toHaveLength(2);

    await tenantTransaction(db(), { orgId: ORG }, tx => markDepositsReminded(tx, scope, reminder!.handled));

    expect(await tenantTransaction(db(), { orgId: ORG }, tx => depositReminderIn(tx, scope, id))).toMatchObject({ due: [], handled: [] });
    expect(await systemTransaction(db(), tx => groupBlockSweep({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }))).toMatchObject({ reminded: 0 });

    // Saving the same deposit again keeps its reminder; a changed amount is a new deposit
    expect((await call(saveGroupDeposits, { blockId: id, version: 2, deposits: [{ dueDate: day(2), amount: '30000', label: 'Advance' }, { dueDate: day(-1), amount: '25000', label: '' }] })).ok).toBe(true);

    const kept = await db().select({ dueDate: groupBlockDeposit.dueDate, remindedAt: groupBlockDeposit.remindedAt }).from(groupBlockDeposit).orderBy(groupBlockDeposit.dueDate);

    expect(kept.map(d => [d.dueDate, d.remindedAt !== null])).toEqual([[day(-1), false], [day(2), true]]);
  });

  it('books outside a block as before: a plain booking leaves the block\'s rooms alone', async () => {
    const id = await block();
    as('user_fd');
    // One deluxe left on nights 3 and 4 (4 rooms, 3 held)
    const plain = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(3), departure: day(5), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(plain.ok).toBe(true);
    expect(await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(3), departure: day(4), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null })).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY' } });
    expect(await countsOf(id, ids.dlx)).toEqual([[day(3), 3, 0], [day(4), 3, 0]]);
    expect((await pickUp(id)).ok).toBe(true);

    await expectInventoryMatches();
  });
});
