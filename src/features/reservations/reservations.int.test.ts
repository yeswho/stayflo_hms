import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, folio, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, rateRestriction, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { createReservation } from './actions';
import { getGuestStays, getReservation } from './queries';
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
const OTHER_ORG = 'org_other';
const TODAY = '2026-12-07';
const as = (userId: string) => {
  h.session = { userId, orgId: ORG, orgRole: 'org:member' };
};

describe('create reservation (Unit 2.2)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', corp: '', asha: '', otherGuest: '' };
  const book = (extra: object = {}, idempotencyKey: string = crypto.randomUUID()) => createReservation({
    propertySlug: 'pokhara',
    propertyId: ids.pokhara,
    idempotencyKey,
    input: {
      guestId: ids.asha,
      roomTypeId: ids.dlx,
      ratePlanId: ids.bar,
      arrival: TODAY,
      departure: addDays(TODAY, 2),
      adults: 3,
      children: 0,
      source: 'phone',
      guarantee: 'card',
      specialRequests: ' Lake view ',
      override: null,
      ...extra,
    },
  });
  const sold = async () => (await db().select({ night: roomTypeInventory.stayDate, sold: roomTypeInventory.sold }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, ids.dlx)).orderBy(roomTypeInventory.stayDate)).slice(0, 3).map(r => r.sold);

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values(['user_fom', 'user_fd'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      const [t] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 }).returning({ id: roomType.id });
      ids.dlx = t!.id;
      // 2 rooms for 5 nights
      await tx.insert(roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), physical: 2 })));
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = bar!.id;
      const [corp] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'CORP', name: 'Corporate', parentId: ids.bar, derivation: 'percent', derivationValue: -1000n, cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.corp = corp!.id;
      // Priced for the first 3 nights only
      await tx.insert(ratePrice).values(Array.from({ length: 3 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), amountMinor: 10_000_00n + BigInt(i) * 1_000_00n, extraAdultMinor: 1_500_00n })));
      const guests = await tx.insert(guest).values([{ orgId: ORG, firstName: 'Asha', lastName: 'Gurung' }, { orgId: OTHER_ORG, firstName: 'Bikash' }]).returning({ id: guest.id, orgId: guest.orgId });
      ids.asha = guests.find(g => g.orgId === ORG)!.id;
      ids.otherGuest = guests.find(g => g.orgId === OTHER_ORG)!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  const orgCtx = (role: 'front_desk' | 'hk_attendant') =>
    ({ scope: 'org' as const, orgId: ORG, userId: 'u', orgRole: 'org:member', impersonatorUserId: null, grants: [{ propertyId: ids.pokhara, role }], requestId: 'r' });

  it('books: sells one room per night, snapshots the quoted nights, opens folio window 1, numbers, announces and audits', async () => {
    const result = await book({ ratePlanId: ids.corp });

    expect(result).toMatchObject({ ok: true, data: { confirmationNo: 'POK-100001' } });

    const id = result.ok ? result.data.id : '';

    expect(await sold()).toEqual([1, 1, 0]);

    const [row] = await db().select().from(reservation).where(eq(reservation.id, id));

    expect(row).toMatchObject({ status: 'confirmed', stay: `[${TODAY},${addDays(TODAY, 2)})`, specialRequests: 'Lake view', source: 'phone', createdBy: 'user_fd', version: 1 });
    // CORP is BAR −10 % on the room; the extra adult is charged at the base plan's price
    expect(await db().select({ night: reservationNight.stayDate, amount: reservationNight.amountMinor, quoted: reservationNight.quotedMinor }).from(reservationNight).where(eq(reservationNight.reservationId, id)).orderBy(reservationNight.stayDate)).toEqual([
      { night: TODAY, amount: 10_500_00n, quoted: 10_500_00n },
      { night: addDays(TODAY, 1), amount: 11_400_00n, quoted: 11_400_00n },
    ]);
    expect(await db().select({ window: folio.windowNo, payee: folio.payeeName, status: folio.status }).from(folio).where(eq(folio.reservationId, id)))
      .toEqual([{ window: 1, payee: 'Asha Gurung', status: 'open' }]);
    // The channel push hears about the two nights sold (Unit 9.3)
    expect(await db().select({ topic: outbox.topic, payload: outbox.payload }).from(outbox).orderBy(outbox.topic))
      .toEqual([
        { topic: 'ari.changed', payload: { propertyId: ids.pokhara, roomTypeId: ids.dlx, from: TODAY, to: addDays(TODAY, 1), availabilityOnly: true } },
        { topic: 'reservation.created', payload: { propertyId: ids.pokhara, reservationId: id } },
      ]);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.create'));

    expect(entry!.after).toMatchObject({ confirmationNo: 'POK-100001', total: '21900.00', overbooked: false });
    expect(await book()).toMatchObject({ ok: true, data: { confirmationNo: 'POK-100002' } });
  });

  it('refuses a sold-out stay with NO_AVAILABILITY, leaving nothing behind and no number used', async () => {
    await db().update(roomTypeInventory).set({ sold: 2 }).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), eq(roomTypeInventory.stayDate, addDays(TODAY, 1))));

    expect(await book()).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY', fieldErrors: { roomTypeId: ['sold_out'] } } });
    expect(await sold()).toEqual([0, 2, 0]);
    expect(await db().select().from(reservation)).toEqual([]);
    expect(await db().select().from(outbox)).toEqual([]);

    // Overbooking allowance makes room again, and the first booking still gets the first number
    await db().update(roomTypeInventory).set({ overbookAllowance: 1 }).where(eq(roomTypeInventory.roomTypeId, ids.dlx));

    expect(await book()).toMatchObject({ ok: true, data: { confirmationNo: 'POK-100001' } });

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.create'));

    expect(entry!.after).toMatchObject({ overbooked: true });
  });

  it('turns the CHECK constraint into NO_AVAILABILITY when the pre-check was beaten', async () => {
    // Two rooms: two bookings fill them; the third fails at the inventory UPDATE whatever the pre-check saw
    expect((await book()).ok && (await book()).ok).toBe(true);
    expect(await book()).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY' } });
    expect(await sold()).toEqual([2, 2, 0]);
  });

  it('refuses a plan that can\'t be sold, naming the reasons', async () => {
    await db().insert(rateRestriction).values({ orgId: ORG, propertyId: ids.pokhara, stayDate: TODAY, minLos: 3 });

    expect(await book()).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { ratePlanId: ['restricted'], reasons: ['min_los'] } } });
    expect(await book({ adults: 4 })).toMatchObject({ ok: false, error: { fieldErrors: { reasons: ['occupancy', 'min_los'] } } });
    expect(await sold()).toEqual([0, 0, 0]);
  });

  it('overrides the rate only with the permission and a reason, even for nights without a price', async () => {
    const stay = { arrival: addDays(TODAY, 2), departure: addDays(TODAY, 4) };

    expect(await book(stay)).toMatchObject({ ok: false, error: { fieldErrors: { reasons: ['no_price'] } } });
    expect(await book({ ...stay, override: { amount: '9000', reason: 'Long-stay guest' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await book({ ...stay, override: { amount: '9000', reason: '' } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    as('user_fom');
    const result = await book({ ...stay, override: { amount: '9000', reason: 'Long-stay guest' } });

    expect(result.ok).toBe(true);
    expect(await db().select({ amount: reservationNight.amountMinor, quoted: reservationNight.quotedMinor }).from(reservationNight).orderBy(reservationNight.stayDate))
      .toEqual([{ amount: 9_000_00n, quoted: 12_000_00n + 1_500_00n }, { amount: 9_000_00n, quoted: 0n }]);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.create'));

    expect(entry).toMatchObject({ reason: 'Long-stay guest', after: { total: '18000.00', override: { amount: '9000.00', quotedTotal: '13500.00' } } });
  });

  it('refuses another org\'s guest, a past arrival and a stay too long; replays a retried submission', async () => {
    expect(await book({ guestId: ids.otherGuest })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', fieldErrors: { guestId: ['not_found'] } } });
    expect(await book({ arrival: addDays(TODAY, -1) })).toMatchObject({ ok: false, error: { fieldErrors: { arrival: ['past'] } } });
    expect(await book({ departure: addDays(TODAY, 31) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    const key = crypto.randomUUID();
    const first = await book({}, key);

    expect(await book({}, key)).toEqual(first);
    expect(await sold()).toEqual([1, 1, 0]);
  });

  it('reads the booking back and lists it in the guest\'s stays', async () => {
    const result = await book({ override: null, ratePlanId: ids.corp });
    const id = result.ok ? result.data.id : '';
    const ctx = { ...orgCtx('front_desk'), scope: 'property' as const, propertyId: ids.pokhara, role: 'front_desk' as const, propertySlug: 'pokhara', propertyName: 'Pokhara', timezone: 'Asia/Kathmandu', currency: 'NPR', businessDate: TODAY, fiscalCalendar: 'nepal' as const, country: 'NP' };

    expect(await getReservation(ctx, id)).toMatchObject({
      confirmationNo: 'POK-100001',
      guest: { firstName: 'Asha' },
      roomType: { code: 'DLX' },
      ratePlan: { code: 'CORP' },
      nights: [{ night: TODAY, amount: '10500.00', quoted: null }, { night: addDays(TODAY, 1), amount: '11400.00', quoted: null }],
      total: '21900.00',
    });
    // Window 1 is opened with the booking; the folio panel reads it (Unit 4.2)
    expect(await h.testDb!.db.select({ windowNo: folio.windowNo, payeeName: folio.payeeName, status: folio.status }).from(folio).where(eq(folio.reservationId, id))).toEqual([{ windowNo: 1, payeeName: 'Asha Gurung', status: 'open' }]);
    expect(await getGuestStays(orgCtx('front_desk'), ids.asha)).toEqual([
      expect.objectContaining({ confirmationNo: 'POK-100001', propertySlug: 'pokhara', arrival: TODAY, status: 'confirmed', roomTypeCode: 'DLX', canOpen: true }),
    ]);
    expect((await getGuestStays(orgCtx('hk_attendant'), ids.asha))[0]!.canOpen).toBe(false);
  });
});
