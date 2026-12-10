import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { checkOut } from '@/features/frontdesk/actions';
import { placeKitchenOrder } from '@/features/restaurant/actions';
import { getStayOrders } from '@/features/restaurant/queries';
import { auditLog, businessDay, chargeCode, folio, folioPosting, guest, kitchenOrder, kitchenOrderItem, kotSequence, menuCategory, menuItem, organization, orgMember, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';

// Kitchen orders and staff room-service orders (Unit 5.4, FR-20.5, FR-20.7): consecutive KOT numbers per
// business day, snapshots, the checked-in rule, who may order, frozen history and the check-out guard.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
type Result = { ok: boolean; data?: any; error?: any };

describe('kitchen orders (Unit 5.4)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object, idempotencyKey: string = crypto.randomUUID()) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey, input });
  const order = (extra: object = {}) => call(placeKitchenOrder, { reservationId: ids.inHouse, items: [{ menuItemId: ids.momo, quantity: 2, note: 'Extra achar' }, { menuItemId: ids.tea, quantity: 1 }], note: 'Knock softly', ...extra });
  const sys = <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(db(), fn);

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await sys(async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      const users = ['user_fd', 'user_waiter', 'user_chef', 'user_fom'];
      await tx.insert(orgMember).values(users.map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { ...s, userId: 'user_waiter', role: 'waiter', grantedBy: 'x' },
        { ...s, userId: 'user_chef', role: 'kitchen_staff', grantedBy: 'x' },
        { ...s, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const codes = await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode);
      ids.FOOD = codes.find(c => c.code === 'FOOD')!.id;
      ids.BEV = codes.find(c => c.code === 'BEV')!.id;

      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const rooms = await tx.insert(room).values(['101', '102'].map(number => ({ ...s, roomTypeId: type!.id, number }))).returning({ id: room.id, number: room.number });
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const book = async (no: string, roomNo: string, status: 'confirmed' | 'checked_in') => {
        const [row] = await tx.insert(reservation).values({ ...s, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2026-12-06', departure: '2026-12-09', adults: 2, status, source: 'phone', ...(status === 'checked_in' && { checkedInAt: new Date('2026-12-06T10:00:00Z') }) }).returning({ id: reservation.id });
        await tx.insert(roomAssignment).values({ ...s, roomId: rooms.find(r => r.number === roomNo)!.id, kind: 'reservation', reservationId: row!.id, startDate: '2026-12-06', endDate: '2026-12-09' });
        await tx.insert(folio).values({ ...s, reservationId: row!.id, payeeName: 'Asha Gurung' });
        return row!.id;
      };
      ids.inHouse = await book('R-1', '101', 'checked_in');
      ids.notArrived = await book('R-2', '102', 'confirmed');

      const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains' }).returning({ id: menuCategory.id });
      const dish = { ...s, categoryId: mains!.id, currency: 'NPR' };
      const items = await tx.insert(menuItem).values([
        { ...dish, name: 'Chicken momo', chargeCodeId: ids.FOOD, priceMinor: 45000n },
        { ...dish, name: 'Masala tea', chargeCodeId: ids.BEV, priceMinor: 12000n },
        { ...dish, name: 'Dal bhat', chargeCodeId: ids.FOOD, priceMinor: 65000n, isAvailable: false },
      ]).returning({ id: menuItem.id, name: menuItem.name });
      ids.momo = items[0]!.id;
      ids.tea = items[1]!.id;
      ids.dalBhat = items[2]!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('numbers tickets consecutively per business day, snapshots each line, and audits the order', async () => {
    const first = await order();
    const second = await order({ items: [{ menuItemId: ids.tea, quantity: 3 }], note: '' });

    expect(first).toMatchObject({ ok: true, data: { kotNo: 1 } });
    expect(second).toMatchObject({ ok: true, data: { kotNo: 2 } });

    const [placed] = await sys(tx => tx.select().from(kitchenOrder).where(eq(kitchenOrder.id, first.data.id)));

    expect(placed).toMatchObject({ businessDate: TODAY, status: 'placed', source: 'staff', guestName: 'Asha Gurung', note: 'Knock softly', placedBy: 'user_fd', reservationId: ids.inHouse });

    const lines = await sys(tx => tx.select().from(kitchenOrderItem).where(eq(kitchenOrderItem.orderId, first.data.id)));

    expect(lines.map(l => [l.name, l.quantity, l.unitPriceMinor, l.chargeCodeId, l.note]).sort()).toEqual([
      ['Chicken momo', 2, 45000n, ids.FOOD, 'Extra achar'],
      ['Masala tea', 1, 12000n, ids.BEV, ''],
    ]);

    const [entry] = await sys(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'kitchen_order.placed')).limit(1));

    expect(entry).toMatchObject({ entityId: first.data.id, actorUserId: 'user_fd', after: { kotNo: 1, room: '101', total: '1020.00' } });

    // The next business day starts again at 1
    await sys(tx => tx.update(property).set({ currentBusinessDate: '2026-12-08' }).where(eq(property.id, ids.pokhara!)));

    expect(await order()).toMatchObject({ ok: true, data: { kotNo: 1 } });
    expect(await sys(tx => tx.select({ date: kotSequence.businessDate, next: kotSequence.nextNo }).from(kotSequence).orderBy(kotSequence.businessDate))).toEqual([
      { date: TODAY, next: 3 },
      { date: '2026-12-08', next: 2 },
    ]);
  });

  it('keeps the price ordered when the menu changes later', async () => {
    const placed = await order();
    await sys(tx => tx.update(menuItem).set({ priceMinor: 50000n, name: 'Chicken momo (10)' }).where(eq(menuItem.id, ids.momo!)));

    const [view] = await getStayOrders({ orgId: ORG, propertyId: ids.pokhara } as never, ids.inHouse!);

    expect(view).toMatchObject({ id: placed.data.id, kotNo: 1, status: 'placed', totalMinor: '102000' });
    expect(view!.items).toEqual([
      { name: 'Chicken momo', quantity: 2, unitPriceMinor: '45000', note: 'Extra achar' },
      { name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', note: '' },
    ]);
  });

  it('refuses a stay that is not checked in, and sold-out dishes, without using a ticket number', async () => {
    expect(await order({ reservationId: ids.notArrived })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { reservationId: ['not_in_house'] } } });
    expect(await order({ items: [{ menuItemId: ids.dalBhat, quantity: 1 }, { menuItemId: ids.tea, quantity: 1 }] })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { items: ['unavailable'], unavailable: [ids.dalBhat] } } });

    expect(await order()).toMatchObject({ ok: true, data: { kotNo: 1 } });
  });

  it('lets front desk, front office managers and waiters order, not the kitchen', async () => {
    as('user_waiter');

    expect(await order()).toMatchObject({ ok: true });

    as('user_fom');

    expect(await order()).toMatchObject({ ok: true });

    as('user_chef');

    expect(await order()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('places an order once for a retried submission', async () => {
    const key = crypto.randomUUID();
    const input = { reservationId: ids.inHouse, items: [{ menuItemId: ids.tea, quantity: 1 }] };

    const first = await call(placeKitchenOrder, input, key);
    const again = await call(placeKitchenOrder, input, key);

    expect(again).toEqual(first);
    expect(await sys(tx => tx.select().from(kitchenOrder))).toHaveLength(1);
  });

  it('freezes delivered and cancelled orders, and lets a line change only its posting, once', async () => {
    const placed = await order();
    const orderId = placed.data.id as string;
    const pg = async (fn: () => Promise<unknown>) => fn().then(() => 'ok', (error: any) => error.cause?.code ?? error.code);

    // While open, staff can move it on
    await tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrder).set({ status: 'preparing', preparingAt: new Date() }).where(eq(kitchenOrder.id, orderId)));

    // The ticket, stay and origin never change
    expect(await pg(() => tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrder).set({ kotNo: 9 }).where(eq(kitchenOrder.id, orderId))))).toBe('SF001');

    const [line] = await sys(tx => tx.select().from(kitchenOrderItem).where(eq(kitchenOrderItem.orderId, orderId)).limit(1));

    expect(await pg(() => tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrderItem).set({ quantity: 5 }).where(eq(kitchenOrderItem.id, line!.id))))).toBe('SF001');

    const [window] = await sys(tx => tx.select({ id: folio.id }).from(folio).where(eq(folio.reservationId, ids.inHouse!)));
    const posting = async () => (await sys(tx => tx.insert(folioPosting).values({ orgId: ORG, propertyId: ids.pokhara!, folioId: window!.id, businessDate: TODAY, kind: 'payment', unitAmountMinor: 100n, amountMinor: -100n, currency: 'NPR', description: 'test', source: 'payment', sourceRef: crypto.randomUUID(), createdBy: 'seed' }).returning({ id: folioPosting.id })))[0]!.id;
    const [p1, p2] = [await posting(), await posting()];
    await tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrderItem).set({ postingId: p1 }).where(eq(kitchenOrderItem.id, line!.id)));

    expect(await pg(() => tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrderItem).set({ postingId: p2 }).where(eq(kitchenOrderItem.id, line!.id))))).toBe('SF001');

    // Cancelled is final, even for the owner, and nothing is ever deleted
    await tenantTransaction(db(), { orgId: ORG }, tx => tx.update(kitchenOrder).set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'user_fom', cancelReason: 'Guest changed mind' }).where(eq(kitchenOrder.id, orderId)));

    expect(await pg(() => sys(tx => tx.update(kitchenOrder).set({ status: 'placed', cancelledAt: null, cancelReason: null }).where(eq(kitchenOrder.id, orderId))))).toBe('SF001');
    expect(await pg(() => sys(tx => tx.delete(kitchenOrder).where(eq(kitchenOrder.id, orderId))))).not.toBe('ok');
    expect(await pg(() => tenantTransaction(db(), { orgId: ORG }, tx => tx.delete(kitchenOrderItem)))).toBe('42501');
  });

  it('refuses check-out while room service is open, listing the tickets', async () => {
    await order();
    await order();
    as('user_fom');
    const leave = () => call(checkOut, { reservationId: ids.inHouse, version: 1, settleWithBalance: false });

    expect(await leave()).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { kitchenOrders: ['1', '2'] } } });

    await sys(tx => tx.update(kitchenOrder).set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: 'user_fom', cancelReason: 'Guest left early' }).where(and(eq(kitchenOrder.propertyId, ids.pokhara!), eq(kitchenOrder.status, 'placed'))));

    expect(await leave()).toMatchObject({ ok: true });
  });
});
