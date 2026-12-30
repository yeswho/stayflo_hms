import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIn, checkOut, walkIn } from '@/features/frontdesk/actions';
import { getFrontDeskBoard, getRegistrationCard } from '@/features/frontdesk/queries';
import { assignRoom, cancelReservation, createReservation, lookupGuestVehicles, saveVehicles } from '@/features/reservations/actions';
import { getReservation } from '@/features/reservations/queries';
import { auditLog, guest, organization, orgMember, property, propertyMember, ratePlan, ratePrice, reservation, reservationVehicle, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Vehicle details on a stay (Unit 14.1, FR-26.1): given at booking, at check-in or a walk-in, or later on
// the reservation; replaced as a list until check-out; on the board, the registration card and offered
// again to a returning guest.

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
type Result = { ok: boolean; data?: any; error?: any };

const registrationFields = { purposeOfVisit: '', arrivedFrom: '', nextDestination: '', cardSigned: false, idScanKeys: [] as string[], roomNotReady: null };
const swift = { plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' };
const bike = { plate: 'बा ९३ प ५५', kind: 'motorbike', note: '' };

describe('vehicle details (Unit 14.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '' };
  const rooms: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const book = async (extra: object = {}) => {
    const result = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(0), departure: day(2), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null, ...extra });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const version = async (id: string) => (await db().select({ version: reservation.version }).from(reservation).where(eq(reservation.id, id)))[0]!.version;
  const vehicles = async (id: string) => (await db()
    .select({ plate: reservationVehicle.plate, plateKey: reservationVehicle.plateKey, kind: reservationVehicle.kind, note: reservationVehicle.note })
    .from(reservationVehicle)
    .where(eq(reservationVehicle.reservationId, id))
    .orderBy(asc(reservationVehicle.sort)));
  const save = (reservationId: string, list: object[]) => call(saveVehicles, { reservationId, vehicles: list });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_hk'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hk', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const created = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '102', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '103', hkStatus: 'inspected' },
      ]).returning({ id: room.id, number: room.number });
      for (const r of created) {
        rooms[r.number] = r.id;
      }
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 2 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('keeps the vehicles given at booking, with the plate as typed and a key for matching', async () => {
    const id = await book({ vehicles: [swift, bike] });

    expect(await vehicles(id)).toEqual([
      { plate: 'BA 2 PA 1234', plateKey: 'BA2PA1234', kind: 'car', note: 'Silver Swift' },
      { plate: 'बा ९३ प ५५', plateKey: 'बा93प55', kind: 'motorbike', note: null },
    ]);

    const detail = await getReservation(await requireTenant('pokhara'), id);

    expect(detail!.vehicles).toEqual([{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }, { plate: 'बा ९३ प ५५', kind: 'motorbike', note: null }]);
  });

  it('replaces the list on save: kept plates change in place, missing ones go, and it is audited', async () => {
    const id = await book({ vehicles: [swift, bike] });

    expect(await save(id, [{ plate: 'ba-2-pa-1234', kind: 'jeep_suv', note: 'Moved to the back gate' }])).toMatchObject({ ok: true, data: { vehicles: 1 } });
    expect(await vehicles(id)).toEqual([{ plate: 'ba-2-pa-1234', plateKey: 'BA2PA1234', kind: 'jeep_suv', note: 'Moved to the back gate' }]);

    const [entry] = await db().select({ before: auditLog.before, after: auditLog.after, actor: auditLog.actorUserId }).from(auditLog).where(and(eq(auditLog.action, 'reservation.vehicles_saved'), eq(auditLog.entityId, id))).orderBy(asc(auditLog.at)).offset(1);

    expect(entry).toMatchObject({
      actor: 'user_fd',
      before: { vehicles: [{ plate: 'BA 2 PA 1234', kind: 'car' }, { plate: 'बा ९३ प ५५', kind: 'motorbike' }] },
      after: { vehicles: [{ plate: 'ba-2-pa-1234', kind: 'jeep_suv', note: 'Moved to the back gate' }] },
    });
    expect((await save(id, [])).ok).toBe(true);
    expect(await vehicles(id)).toEqual([]);
  });

  it('refuses the same plate twice, more than 5 vehicles and a stay that has ended', async () => {
    const id = await book();

    expect(await save(id, [swift, { ...swift, plate: 'ba2pa1234' }])).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await save(id, Array.from({ length: 6 }, (_, i) => ({ plate: `GA 1 KHA ${i}0`, kind: 'car', note: '' })))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await save(id, [{ ...swift, plate: ' - ' }])).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    expect((await call(cancelReservation, { id, version: await version(id), reason: 'Plans changed', waiveFee: false })).ok).toBe(true);
    expect(await save(id, [swift])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['cancelled'] } } });
  });

  it('needs reservation.modify to change vehicles', async () => {
    const id = await book();
    as('user_hk');

    expect(await save(id, [swift])).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('takes vehicles at check-in and on a walk-in, shows them on the board and the card, and drops them from the house at check-out', async () => {
    const id = await book({ vehicles: [swift] });

    expect((await call(assignRoom, { reservationId: id, roomId: rooms['102'], from: null })).ok).toBe(true);
    // The check-in sheet sends the whole list: the bike is added, the car kept
    expect((await call(checkIn, { reservationId: id, version: await version(id), roomId: null, ...registrationFields, vehicles: [swift, bike] })).ok).toBe(true);
    expect((await vehicles(id)).map(v => v.plate)).toEqual(['BA 2 PA 1234', 'बा ९३ प ५५']);

    const walked = await call(walkIn, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, departure: day(1), adults: 1, children: 0, roomId: rooms['103'], ...registrationFields, vehicles: [{ plate: 'GA 3 KHA 77', kind: 'van', note: '' }] });

    expect(walked.ok).toBe(true);
    expect((await vehicles(walked.data.id)).map(v => v.plate)).toEqual(['GA 3 KHA 77']);

    const ctx = await requireTenant('pokhara');
    const board = await getFrontDeskBoard(ctx);

    expect(board.inHouse.map(s => s.vehicles.map(v => v.plate))).toEqual([['BA 2 PA 1234', 'बा ९३ प ५५'], ['GA 3 KHA 77']]);
    expect((await getRegistrationCard(ctx, id))!.vehicles).toEqual([{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }, { plate: 'बा ९३ प ५५', kind: 'motorbike', note: null }]);

    // Leaving: off the house, kept on the reservation as history, and no longer editable
    await db().update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara));

    expect((await call(checkOut, { reservationId: walked.data.id, version: await version(walked.data.id), settleWithBalance: false })).ok).toBe(true);

    const later = await getFrontDeskBoard(await requireTenant('pokhara'));

    expect(later.inHouse.flatMap(s => s.vehicles.map(v => v.plate))).toEqual(['BA 2 PA 1234', 'बा ९३ प ५५']);
    expect((await vehicles(walked.data.id)).map(v => v.plate)).toEqual(['GA 3 KHA 77']);
    expect(await save(walked.data.id, [])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['checked_out'] } } });
  });

  it('offers a returning guest the vehicles of their latest stay that had any', async () => {
    expect(await lookupGuestVehicles('pokhara', ids.asha)).toEqual([]);

    await book({ vehicles: [swift] });
    await book({ arrival: day(3), departure: day(4), vehicles: [bike] });
    // A later stay without vehicles doesn't hide the last ones
    await book({ arrival: day(5), departure: day(6) });

    expect(await lookupGuestVehicles('pokhara', ids.asha)).toEqual([{ plate: 'बा ९३ प ५५', kind: 'motorbike', note: null }]);

    as('user_hk');

    expect(await lookupGuestVehicles('pokhara', ids.asha)).toBeNull();
  });
});
