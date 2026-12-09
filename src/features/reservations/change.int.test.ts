import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, rateRestriction, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { cancelReservation, createReservation, markNoShow, modifyReservation, previewModification } from './actions';
import { reservation, reservationNight } from './schema';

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

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
const as = (userId: string) => {
  h.session = { userId, orgId: ORG, orgRole: 'org:member' };
};

describe('modify, cancel and no-show (Unit 2.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', ste: '', bar: '', nrf: '', asha: '' };
  const call = <I>(fn: (c: { propertySlug: string; propertyId: string; idempotencyKey: string; input: I }) => Promise<unknown>, input: I) =>
    fn({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input }) as Promise<{ ok: boolean; data?: any; error?: any }>;
  const book = async (extra: object = {}) => {
    const result = await call(createReservation, {
      guestId: ids.asha,
      roomTypeId: ids.dlx,
      ratePlanId: ids.bar,
      arrival: day(1),
      departure: day(3),
      adults: 2,
      children: 0,
      source: 'phone',
      guarantee: 'none',
      specialRequests: '',
      override: null,
      ...extra,
    });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const read = async (id: string) => (await db().select().from(reservation).where(eq(reservation.id, id)))[0]!;
  const nightsOf = async (id: string) => (await db().select({ night: reservationNight.stayDate, amount: reservationNight.amountMinor }).from(reservationNight).where(eq(reservationNight.reservationId, id)).orderBy(reservationNight.stayDate)).map(n => [n.night, n.amount]);
  const edit = async (id: string, change: object) => {
    const r = await read(id);
    return call(modifyReservation, {
      id,
      version: r.version,
      roomTypeId: r.roomTypeId,
      ratePlanId: r.ratePlanId,
      arrival: r.arrival,
      departure: r.departure,
      adults: r.adults,
      children: r.children,
      guarantee: r.guarantee,
      specialRequests: r.specialRequests ?? '',
      override: null,
      ...change,
    });
  };
  const soldOf = async (typeId: string) => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, typeId)).orderBy(roomTypeInventory.stayDate)).map(r => r.sold);

  /** Every inventory row sells exactly the nights of the confirmed reservations on it. */
  const expectInventoryMatchesReservations = async () => {
    const counted = await db().execute(sql`
      select i.room_type_id, i.stay_date, i.sold,
        (select count(*)::int from reservation_night n join reservation r on r.id = n.reservation_id
         where r.room_type_id = i.room_type_id and n.stay_date = i.stay_date and r.status in ('confirmed', 'checked_in')) as booked
      from room_type_inventory i`);
    for (const row of (counted as unknown as { rows: { sold: number; booked: number }[] }).rows) {
      expect(row.sold).toBe(row.booked);
    }
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fom', 'user_fd', 'user_rm'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'x' },
      ]);
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
        { orgId: ORG, propertyId: ids.pokhara, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(t => t.code === 'DLX')!.id;
      ids.ste = types.find(t => t.code === 'STE')!.id;
      await tx.insert(roomTypeInventory).values(types.flatMap(t => Array.from({ length: 8 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: t.id, stayDate: day(i), physical: 2 }))));
      const plans = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } },
        { orgId: ORG, propertyId: ids.pokhara, code: 'NRF', name: 'Non-refundable', cancellationPolicy: { type: 'non_refundable' } },
      ]).returning({ id: ratePlan.id, code: ratePlan.code });
      ids.bar = plans.find(x => x.code === 'BAR')!.id;
      ids.nrf = plans.find(x => x.code === 'NRF')!.id;
      await tx.insert(ratePrice).values(plans.flatMap(plan => types.flatMap(t => Array.from({ length: 8 }, (_, i) => ({
        orgId: ORG,
        propertyId: ids.pokhara,
        ratePlanId: plan.id,
        roomTypeId: t.id,
        stayDate: day(i),
        amountMinor: (t.code === 'STE' ? 20_000_00n : 10_000_00n) - (plan.code === 'NRF' ? 1_000_00n : 0n),
        extraAdultMinor: 1_500_00n,
      })))));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
    // Only Date is faked: the hotel clock for cancellation deadlines (Kathmandu, 7 Dec 12:00)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-07T06:15:00Z') });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('extends, shortens and moves a stay, selling and releasing only the difference and keeping booked prices', async () => {
    const id = await book();
    await db().update(ratePrice).set({ amountMinor: 15_000_00n }).where(eq(ratePrice.ratePlanId, ids.bar));

    expect(await edit(id, { departure: day(4) })).toMatchObject({ ok: true, data: { version: 2, changed: true } });
    // Booked nights keep 10,000; the added night is priced today
    expect(await nightsOf(id)).toEqual([[day(1), 10_000_00n], [day(2), 10_000_00n], [day(3), 15_000_00n]]);
    expect((await soldOf(ids.dlx)).slice(0, 5)).toEqual([0, 1, 1, 1, 0]);

    expect((await edit(id, { arrival: day(2), departure: day(5) })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(0, 6)).toEqual([0, 0, 1, 1, 1, 0]);
    expect(await nightsOf(id)).toEqual([[day(2), 10_000_00n], [day(3), 15_000_00n], [day(4), 15_000_00n]]);

    await expectInventoryMatchesReservations();

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.modify')).orderBy(auditLog.at).limit(1);

    expect(entry).toMatchObject({ before: { departure: day(3), total: '20000.00' }, after: { departure: day(4), total: '35000.00' } });
  });

  it('moves to another room type or plan and re-prices every night', async () => {
    const id = await book();

    expect((await edit(id, { roomTypeId: ids.ste })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect((await soldOf(ids.ste)).slice(0, 4)).toEqual([0, 1, 1, 0]);
    expect(await nightsOf(id)).toEqual([[day(1), 20_000_00n], [day(2), 20_000_00n]]);

    expect((await edit(id, { roomTypeId: ids.dlx, ratePlanId: ids.nrf, adults: 3 })).ok).toBe(true);
    expect(await nightsOf(id)).toEqual([[day(1), 10_500_00n], [day(2), 10_500_00n]]);

    await expectInventoryMatchesReservations();
  });

  it('refuses a stale edit with VERSION_CONFLICT and changes nothing', async () => {
    const id = await book();
    const r = await read(id);
    const stale = { id, version: r.version, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(1), departure: day(5), adults: 2, children: 0, guarantee: 'none', specialRequests: '', override: null };

    expect((await edit(id, { specialRequests: 'Quiet room' })).ok).toBe(true);
    expect(await call(modifyReservation, stale)).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    expect((await read(id)).departure).toBe(day(3));
    expect(await previewModification('pokhara', stale)).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' });

    await expectInventoryMatchesReservations();
  });

  it('refuses nights that are sold out, but lets a full house keep and trim what it holds', async () => {
    const a = await book();
    await book();

    // Both rooms are taken on nights 1–2; night 3 is free, night 4 is closed
    await db().update(roomTypeInventory).set({ sold: 2 }).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), eq(roomTypeInventory.stayDate, day(4))));

    expect(await edit(a, { departure: day(5) })).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY', fieldErrors: { nights: [day(4)] } } });

    const r = await read(a);

    expect(await previewModification('pokhara', { ...r, specialRequests: '', departure: day(5), override: null })).toMatchObject({ ok: false, code: 'NO_AVAILABILITY' });

    await db().update(roomTypeInventory).set({ sold: 0 }).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), eq(roomTypeInventory.stayDate, day(4))));
    // A night held on this type is kept even when it is now closed to sale
    await db().insert(rateRestriction).values({ orgId: ORG, propertyId: ids.pokhara, stayDate: day(1), stopSell: true });

    expect(await previewModification('pokhara', { ...r, specialRequests: '', departure: day(4), override: null })).toEqual({
      ok: true,
      changed: true,
      nights: [{ night: day(1), before: '10000.00', after: '10000.00' }, { night: day(2), before: '10000.00', after: '10000.00' }, { night: day(3), before: null, after: '10000.00' }],
      totalBefore: '20000.00',
      totalAfter: '30000.00',
    });
    expect((await edit(a, { departure: day(4) })).ok).toBe(true);
    expect((await edit(a, { arrival: day(2) })).ok).toBe(true);
    // … but a closed night can't be added back
    expect(await edit(a, { arrival: day(1) })).toMatchObject({ ok: false, error: { fieldErrors: { reasons: ['stop_sell'] } } });

    await expectInventoryMatchesReservations();
  });

  it('changes details without touching the stay, and audits a save with no change', async () => {
    const id = await book();
    await db().insert(rateRestriction).values({ orgId: ORG, propertyId: ids.pokhara, stayDate: day(1), minLos: 5 });

    expect(await edit(id, { specialRequests: 'Late arrival', guarantee: 'card' })).toMatchObject({ ok: true, data: { changed: true } });
    expect(await read(id)).toMatchObject({ specialRequests: 'Late arrival', guarantee: 'card', version: 2 });
    expect(await edit(id, {})).toMatchObject({ ok: true, data: { changed: false, version: 2 } });
    expect(await edit(id, { departure: day(4) })).toMatchObject({ ok: false, error: { fieldErrors: { reasons: ['min_los'] } } });
  });

  it('overrides the rate on a modification only with the permission', async () => {
    const id = await book();

    expect(await edit(id, { override: { amount: '8000', reason: 'Loyal guest' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');

    expect((await edit(id, { override: { amount: '8000', reason: 'Loyal guest' } })).ok).toBe(true);
    expect(await nightsOf(id)).toEqual([[day(1), 8_000_00n], [day(2), 8_000_00n]]);
    expect((await read(id)).rateOverrideReason).toBe('Loyal guest');

    // Extending keeps the overridden nights and the reason; changing the plan re-prices and drops it
    expect((await edit(id, { departure: day(4) })).ok).toBe(true);
    expect((await read(id)).rateOverrideReason).toBe('Loyal guest');
    expect((await edit(id, { ratePlanId: ids.nrf })).ok).toBe(true);
    expect((await read(id)).rateOverrideReason).toBeNull();
  });

  it('cancels free before the deadline and with the policy fee after it, releasing the nights', async () => {
    const free = await book({ arrival: day(4), departure: day(6) });
    const late = await book({ arrival: day(0), departure: day(2) });
    const nrf = await book({ ratePlanId: ids.nrf, arrival: day(3), departure: day(5) });
    const cancel = async (id: string, extra: object = {}) => call(cancelReservation, { id, version: (await read(id)).version, reason: 'Plans changed', waiveFee: false, ...extra });

    expect(await cancel(free)).toMatchObject({ ok: true, data: { feeMinor: '0' } });
    expect(await cancel(late)).toMatchObject({ ok: true, data: { feeMinor: '1000000' } });
    expect(await cancel(nrf, { waiveFee: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');

    expect(await cancel(nrf, { waiveFee: true })).toMatchObject({ ok: true, data: { feeMinor: '0' } });

    expect(await read(late)).toMatchObject({ status: 'cancelled', cancelReason: 'Plans changed', cancellationFeeMinor: 10_000_00n, version: 2 });
    expect(await soldOf(ids.dlx)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'reservation.cancelled')))
      .toContainEqual({ payload: { propertyId: ids.pokhara, reservationId: late, kind: 'cancelled', feeMinor: '1000000', currency: 'NPR' } });

    const [waived] = await db().select().from(auditLog).where(and(eq(auditLog.action, 'reservation.cancel'), eq(auditLog.entityId, nrf), eq(auditLog.outcome, 'succeeded')));

    expect(waived!.after).toMatchObject({ fee: '0.00', waivedFee: '18000.00' });
    // A cancelled reservation can't be cancelled or modified again
    expect(await cancel(late)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await edit(late, { departure: day(3) })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    await expectInventoryMatchesReservations();
  });

  it('marks a no-show from the arrival day only, with the fee, and releases the nights', async () => {
    const today = await book({ arrival: day(0), departure: day(3) });
    const later = await book();
    const noShow = async (id: string) => call(markNoShow, { id, version: (await read(id)).version, waiveFee: false });

    expect(await noShow(today)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');

    expect(await noShow(later)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { arrival: ['not_yet'] } } });
    expect(await noShow(today)).toMatchObject({ ok: true, data: { feeMinor: '1000000' } });
    expect(await read(today)).toMatchObject({ status: 'no_show', cancellationFeeMinor: 10_000_00n });
    expect((await read(today)).noShowAt).not.toBeNull();
    expect((await soldOf(ids.dlx)).slice(0, 4)).toEqual([0, 1, 1, 0]);

    await expectInventoryMatchesReservations();
  });

  it('refuses to change a stay whose arrival has passed', async () => {
    const id = await book({ arrival: day(0), departure: day(2) });
    await db().update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara));

    expect(await edit(id, { departure: day(3) })).toMatchObject({ ok: false, error: { fieldErrors: { arrival: ['passed'] } } });
    // Cancelling releases only the nights from the business date on
    expect((await call(cancelReservation, { id, version: 1, reason: 'Called', waiveFee: false })).ok).toBe(true);
    expect((await soldOf(ids.dlx)).slice(0, 2)).toEqual([1, 0]);
    expect(await db().select({ n: reservationNight.stayDate }).from(reservationNight).where(inArray(reservationNight.reservationId, [id]))).toHaveLength(2);
  });
});
