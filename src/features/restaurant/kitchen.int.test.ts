import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, businessDay, chargeCode, folio, guest, menuCategory, menuItem, organization, orgMember, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { cancelKitchenOrder, markKitchenOrderReady, placeKitchenOrder, startKitchenOrder } from './actions';
import { getKitchenBoard } from './queries';
import { kitchenOrder } from './schema';

// The kitchen display (Unit 5.6, FR-20.5): placed → preparing → ready, cancel with a reason, each move
// conditional on the status it expects, and only the kitchen (and managers) may move tickets.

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

describe('kitchen display (Unit 5.6)', () => {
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
        { ...dish, name: 'Chicken momo', chargeCodeId: ids.FOOD, priceMinor: 45000n, avgPrepMinutes: 25 },
        { ...dish, name: 'Masala tea', chargeCodeId: ids.BEV, priceMinor: 12000n, avgPrepMinutes: 5 },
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

  const ctx = () => ({ orgId: ORG, propertyId: ids.pokhara!, scope: 'property' }) as Parameters<typeof getKitchenBoard>[0];
  const start = (orderId: string, key?: string) => call(startKitchenOrder, { orderId }, key);
  const ready = (orderId: string) => call(markKitchenOrderReady, { orderId });
  const cancel = (orderId: string, reason: string) => call(cancelKitchenOrder, { orderId, reason });
  const status = async (id: string) => (await sys(tx => tx.select({ status: kitchenOrder.status }).from(kitchenOrder).where(eq(kitchenOrder.id, id))))[0]!.status;

  it('moves a ticket placed → preparing → ready, stamps each step, audits it and keeps it on the board', async () => {
    const { data } = await order();
    as('user_chef');

    expect(await start(data.id)).toEqual({ ok: true, data: { id: data.id, status: 'preparing' } });
    expect(await ready(data.id)).toEqual({ ok: true, data: { id: data.id, status: 'ready' } });

    const [row] = await sys(tx => tx.select().from(kitchenOrder).where(eq(kitchenOrder.id, data.id)));

    expect(row!.preparingAt).toBeInstanceOf(Date);
    expect(row!.readyAt).toBeInstanceOf(Date);

    const audits = await sys(tx => tx.select({ action: auditLog.action, actor: auditLog.actorUserId, after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, data.id)));

    expect(audits.map(a => a.action).sort()).toEqual(['kitchen_order.placed', 'kitchen_order.ready', 'kitchen_order.started']);
    expect(audits.find(a => a.action === 'kitchen_order.ready')).toMatchObject({ actor: 'user_chef', after: { status: 'ready', kotNo: 1 } });

    const board = await getKitchenBoard(ctx());

    expect(board.now).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(board.tickets).toMatchObject([{ id: data.id, kotNo: 1, status: 'ready', roomNumber: '101', guestName: 'Asha Gurung', note: 'Knock softly', source: 'staff', estimateMinutes: 25, items: [{ name: 'Chicken momo', quantity: 2, note: 'Extra achar' }, { name: 'Masala tea', quantity: 1, note: '' }] }]);
  });

  it('refuses moves out of order, and lets only one of two cooks start the same ticket', async () => {
    const { data } = await order();
    as('user_chef');

    expect((await ready(data.id)).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { status: ['placed'] } });

    const [a, b] = await Promise.all([start(data.id), start(data.id)]);

    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find(r => !r.ok)!.error).toMatchObject({ code: 'CONFLICT', fieldErrors: { status: ['preparing'] } });

    // A retry of the same request replays its answer rather than meeting the new status
    const key = crypto.randomUUID();
    const { data: second } = await (as('user_fd'), order());
    as('user_chef');

    expect(await start(second.id, key)).toEqual(await start(second.id, key));

    expect((await start(crypto.randomUUID())).error.code).toBe('NOT_FOUND');
  });

  it('cancels with a reason from any state before delivery, then the ticket leaves the board and stays frozen', async () => {
    const { data: placed } = await order();
    const { data: cooked } = await order();
    as('user_chef');
    await start(cooked.id);
    await ready(cooked.id);

    expect((await cancel(placed.id, '  ')).error).toMatchObject({ code: 'VALIDATION_ERROR', fieldErrors: { reason: expect.any(Array) } });
    expect((await cancel(placed.id, 'no')).error.code).toBe('VALIDATION_ERROR');
    expect(await cancel(placed.id, 'Out of chicken')).toMatchObject({ ok: true });
    expect(await cancel(cooked.id, 'Guest went out')).toMatchObject({ ok: true });
    expect((await cancel(placed.id, 'Again')).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { status: ['cancelled'] } });
    expect((await start(placed.id)).error.code).toBe('CONFLICT');

    const [row] = await sys(tx => tx.select().from(kitchenOrder).where(eq(kitchenOrder.id, placed.id)));

    expect(row).toMatchObject({ status: 'cancelled', cancelReason: 'Out of chicken', cancelledBy: 'user_chef' });

    const [audit] = await sys(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'kitchen_order.cancelled')).limit(1));

    expect(audit).toMatchObject({ reason: expect.any(String), before: { status: expect.any(String) } });
    expect((await getKitchenBoard(ctx())).tickets).toEqual([]);
  });

  it('lets the kitchen and managers move tickets, but not a waiter or the front desk', async () => {
    const { data } = await order();

    for (const user of ['user_waiter', 'user_fd']) {
      as(user);

      expect((await start(data.id)).error.code).toBe('FORBIDDEN');
      expect((await cancel(data.id, 'Not mine')).error.code).toBe('FORBIDDEN');
    }
    as('user_fom');

    expect((await start(data.id)).error.code).toBe('FORBIDDEN');
    expect(await cancel(data.id, 'Guest called reception')).toMatchObject({ ok: true });
    expect(await status(data.id)).toBe('cancelled');
  });
});
