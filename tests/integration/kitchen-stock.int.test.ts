import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { nightAuditData, runReport } from '@/features/reports/service/reports';
import { closeRequisition, issueRequisition, receiveOpeningStock, requestStock, saveRecipe, saveStockItem, saveStore, withdrawRequisition } from '@/features/stores/actions';
import { getDishCosts, getRecipes, getRequisitions } from '@/features/stores/queries';
import {
  account,
  businessDay,
  chargeCode,
  event,
  eventDay,
  eventMeal,
  expenseCategory,
  folioPosting,
  guest,
  journalLine,
  kitchenOrder,
  kitchenOrderItem,
  menuCategory,
  menuItem,
  organization,
  orgMember,
  property,
  propertyMember,
  ratePlan,
  recipe,
  reservation,
  room,
  roomType,
  stockBalance,
  stockMovement,
  stockRequisition,
} from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Kitchen stock and food cost (Unit 15.5, ADR-043, FR-28.5): the chef asks the store for rice, the storekeeper
// issues part now and the rest later, or closes what can't come; recipes cost each dish at today's average
// cost; the food cost report sets what was sold (room-service items delivered, event plates served) times
// the recipes against what the kitchen was issued; the night audit shows the day's food cost. A sale never
// moves stock.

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
const TODAY = '2027-01-10';
type Result = { ok: boolean; data?: any; error?: any };

describe('kitchen stock and food cost (Unit 15.5)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', main: '', bar: '', rice: '', oil: '', dalBhat: '', buffet: '', reservation: '', room: '' };
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const ok = async (fn: unknown, input: object) => {
    const result = await call(fn, input);

    expect(result, JSON.stringify(result.error ?? null)).toMatchObject({ ok: true });

    return result.data;
  };
  const balance = async (storeId: string, itemId: string) => {
    const [row] = await db().select().from(stockBalance).where(and(eq(stockBalance.storeId, storeId), eq(stockBalance.itemId, itemId)));
    return row ? { quantity: row.quantityMilli, value: row.valueMinor } : { quantity: 0n, value: 0n };
  };
  const journalNet = async (code: string) => {
    const [a] = await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code)));
    return BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, a!.id)))[0]!.net);
  };
  const ask = async (lines: Array<{ itemId: string; quantity: string }>, storeId = ids.main) => (await ok(requestStock, { storeId, note: 'For dinner', lines })).id as string;
  const statusOf = async (id: string) => (await db().select({ status: stockRequisition.status }).from(stockRequisition).where(eq(stockRequisition.id, id)))[0]!.status;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_sk', 'user_chef', 'user_chef2', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = scope();
      await tx.insert(businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { ...s, userId: 'user_sk', role: 'storekeeper', grantedBy: 'x' },
        { ...s, userId: 'user_chef', role: 'kitchen_staff', grantedBy: 'x' },
        { ...s, userId: 'user_chef2', role: 'kitchen_staff', grantedBy: 'x' },
        { ...s, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const codes = await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode);
      const food = codes.find(c => c.code === 'FOOD')!.id;
      const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains' }).returning({ id: menuCategory.id });
      const [catering] = await tx.insert(menuCategory).values({ ...s, name: 'Banquet', kind: 'catering' }).returning({ id: menuCategory.id });
      const [dal] = await tx.insert(menuItem).values({ ...s, categoryId: mains!.id, name: 'Dal bhat', chargeCodeId: food, priceMinor: 65000n, currency: 'NPR' }).returning({ id: menuItem.id });
      const [buffet] = await tx.insert(menuItem).values({ ...s, categoryId: catering!.id, name: 'Buffet lunch', chargeCodeId: food, priceMinor: 120000n, currency: 'NPR' }).returning({ id: menuItem.id });
      ids.dalBhat = dal!.id;
      ids.buffet = buffet!.id;
      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const [r] = await tx.insert(room).values({ ...s, roomTypeId: type!.id, number: '101' }).returning({ id: room.id });
      ids.room = r!.id;
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const [res] = await tx.insert(reservation).values({ ...s, confirmationNo: 'R-1', guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2027-01-09', departure: '2027-01-12', adults: 2, status: 'checked_in', source: 'phone', checkedInAt: new Date('2027-01-09T10:00:00Z') }).returning({ id: reservation.id });
      ids.reservation = res!.id;
    });
    as('user_sk');
    ids.main = (await ok(saveStore, { id: null, name: 'Main store', nameNe: '', isActive: true })).id;
    ids.bar = (await ok(saveStore, { id: null, name: 'Bar', nameNe: '', isActive: true })).id;
    const [groceries] = await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ids.pokhara), eq(expenseCategory.name, 'Groceries and vegetables')));
    ids.rice = (await ok(saveStockItem, { id: null, name: 'Rice', nameNe: 'चामल', unit: 'kg', expenseCategoryId: groceries!.id, reorderLevel: '', isActive: true })).id;
    ids.oil = (await ok(saveStockItem, { id: null, name: 'Cooking oil', nameNe: '', unit: 'litre', expenseCategoryId: groceries!.id, reorderLevel: '', isActive: true })).id;
    // 40 kg of rice at NPR 110 a kg, 10 litres of oil at NPR 250
    await ok(receiveOpeningStock, { storeId: ids.main, note: '', lines: [{ itemId: ids.rice, quantity: '40', unitCost: '110' }, { itemId: ids.oil, quantity: '10', unitCost: '250' }] });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('the chef asks for rice and oil; the storekeeper issues part now and the rest later', async () => {
    as('user_chef');
    const id = await ask([{ itemId: ids.rice, quantity: '12' }, { itemId: ids.oil, quantity: '2' }]);

    expect(await statusOf(id)).toBe('open');
    // Asking moves nothing
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 40000n, value: 440000n });

    // The kitchen can't issue its own request
    expect(await call(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '12' }] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_sk');

    // All the oil, 10 of the 12 kg of rice
    expect(await ok(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '10' }, { itemId: ids.oil, quantity: '2' }] })).toEqual({ status: 'part_issued', valueMinor: '160000' });
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 30000n, value: 330000n });
    expect(await journalNet('5400')).toBe(160000n);

    const issues = await db().select().from(stockMovement).where(eq(stockMovement.kind, 'issue'));

    expect(issues).toHaveLength(2);
    expect(issues.every(m => m.requisitionId === id && m.department === 'kitchen' && m.reason === 'For dinner')).toBe(true);

    // No more than is still to come
    expect(await call(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '3' }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { 'lines.0.quantity': ['over_remaining', '2'] } } });
    // Nothing at all isn't an issue
    expect(await call(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '0' }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    expect(await ok(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '2' }] })).toMatchObject({ status: 'issued' });
    expect(await call(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '1' }] })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { requisitionId: ['issued'] } } });

    as('user_chef');
    const view = await getRequisitions({ ...scope(), userId: 'user_chef' } as never);

    expect(view.waiting).toEqual([]);
    expect(view.recent[0]).toMatchObject({ id, status: 'issued', mine: true, requestedBy: 'user_chef', lines: [{ name: 'Rice', requested: '12', issued: '12' }, { name: 'Cooking oil', requested: '2', issued: '2' }] });
  });

  it('refuses more than the store holds, and closes or withdraws a request with a reason', async () => {
    as('user_chef');
    const big = await ask([{ itemId: ids.rice, quantity: '50' }]);
    as('user_sk');

    expect(await call(issueRequisition, { requisitionId: big, lines: [{ itemId: ids.rice, quantity: '50' }] })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '40'] } } });

    await ok(issueRequisition, { requisitionId: big, lines: [{ itemId: ids.rice, quantity: '40' }] });

    expect(await call(closeRequisition, { requisitionId: big, reason: '' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await ok(closeRequisition, { requisitionId: big, reason: 'No more rice until Friday' })).toEqual({ status: 'closed' });
    expect(await statusOf(big)).toBe('closed');

    // Whoever asked may withdraw their own, while nothing is issued
    as('user_chef');
    const mine = await ask([{ itemId: ids.oil, quantity: '1' }]);
    as('user_chef2');

    expect(await call(withdrawRequisition, { requisitionId: mine, reason: 'Not needed' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { requisitionId: ['not_yours'] } } });

    as('user_chef');

    expect(await ok(withdrawRequisition, { requisitionId: mine, reason: 'Not needed' })).toEqual({ status: 'closed' });

    // Front desk has nothing to do with the stores
    as('user_fd');

    expect(await call(requestStock, { storeId: ids.main, note: '', lines: [{ itemId: ids.oil, quantity: '1' }] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('costs a dish by its recipe at today\'s average cost, and shows it on the menu', async () => {
    // A batch of 1.5 kg rice and 0.2 litres of oil makes 10 plates of dal bhat: (165 + 50) / 10 = NPR 21.50
    as('user_chef');

    expect(await call(saveRecipe, { menuItemId: ids.dalBhat, portions: 10, lines: [{ itemId: ids.rice, quantity: '1.5' }] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');
    await ok(saveRecipe, { menuItemId: ids.dalBhat, portions: 10, lines: [{ itemId: ids.rice, quantity: '1.5' }, { itemId: ids.oil, quantity: '0.2' }] });

    expect(await getDishCosts({ ...scope(), userId: 'user_gm' } as never)).toEqual({ [ids.dalBhat]: { costMinor: '2150', foodCostBps: 331, incomplete: false } });

    const view = await getRecipes({ ...scope(), userId: 'user_gm' } as never, { menuItemId: ids.dalBhat });

    expect(view.dishes.find(d => d.menuItemId === ids.dalBhat)!.recipe).toEqual({ portions: 10, costMinor: '2150', foodCostBps: 331, incomplete: false, lines: 2 });
    expect(view.open).toEqual({ menuItemId: ids.dalBhat, portions: 10, lines: [{ itemId: ids.rice, quantity: '1.5', costMinor: '16500' }, { itemId: ids.oil, quantity: '0.2', costMinor: '5000' }] });
    expect(view.items.find(i => i.id === ids.rice)!.unitCostMinor).toBe('11000');

    // An item no store holds costs what it last cost coming in
    as('user_chef');
    const allOil = await ask([{ itemId: ids.oil, quantity: '10' }]);
    as('user_sk');
    await ok(issueRequisition, { requisitionId: allOil, lines: [{ itemId: ids.oil, quantity: '10' }] });

    expect(await balance(ids.main, ids.oil)).toEqual({ quantity: 0n, value: 0n });

    expect((await getDishCosts({ ...scope(), userId: 'user_gm' } as never))[ids.dalBhat]!.costMinor).toBe('2150');

    // Saving with no lines removes the recipe
    as('user_gm');

    expect(await ok(saveRecipe, { menuItemId: ids.dalBhat, portions: 1, lines: [] })).toEqual({ menuItemId: ids.dalBhat, removed: true });
    expect(await db().select().from(recipe)).toEqual([]);
  });

  it('sets what was sold by the recipes against what the kitchen was issued, and moves no stock on a sale', async () => {
    as('user_gm');
    // Dal bhat: 0.15 kg rice a plate; the buffet: 0.2 kg a plate
    await ok(saveRecipe, { menuItemId: ids.dalBhat, portions: 10, lines: [{ itemId: ids.rice, quantity: '1.5' }] });
    await ok(saveRecipe, { menuItemId: ids.buffet, portions: 1, lines: [{ itemId: ids.rice, quantity: '0.2' }] });
    const movementsBefore = (await db().select().from(stockMovement)).length;

    await systemTransaction(db(), async (tx) => {
      const s = scope();
      const [delivered] = await tx.insert(kitchenOrder).values({ ...s, businessDate: TODAY, kotNo: 1, roomId: ids.room, reservationId: ids.reservation, source: 'staff', status: 'delivered', guestName: 'Asha Gurung', placedBy: 'user_fd', deliveredAt: new Date(), deliveredBy: 'user_fd' }).returning({ id: kitchenOrder.id });
      const [placed] = await tx.insert(kitchenOrder).values({ ...s, businessDate: TODAY, kotNo: 2, roomId: ids.room, reservationId: ids.reservation, source: 'staff', guestName: 'Asha Gurung', placedBy: 'user_fd' }).returning({ id: kitchenOrder.id });
      const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(eq(chargeCode.code, 'FOOD'));
      const line = { ...s, menuItemId: ids.dalBhat, name: 'Dal bhat', chargeCodeId: food!.id, unitPriceMinor: 65000n, currency: 'NPR' };
      await tx.insert(kitchenOrderItem).values([{ ...line, orderId: delivered!.id, quantity: 4 }, { ...line, orderId: placed!.id, quantity: 3 }]);
      const [e] = await tx.insert(event).values({ ...s, eventNo: 1, name: 'Sharma wedding lunch', type: 'wedding', status: 'confirmed', organiserName: 'Sharma family', contactName: 'Ram Sharma', createdBy: 'user_gm' }).returning({ id: event.id });
      const [d] = await tx.insert(eventDay).values({ ...s, eventId: e!.id, date: TODAY, expected: 25, guaranteed: 20 }).returning({ id: eventDay.id });
      const meal = { ...s, eventId: e!.id, eventDayId: d!.id, menuItemId: ids.buffet, name: 'Buffet lunch', chargeCodeId: food!.id, unitPriceMinor: 120000n, serveAt: new Date(`${TODAY}T07:00:00Z`), plannedPlates: 25 };
      await tx.insert(eventMeal).values([
        { ...meal, servedPlates: 20, status: 'served', preparingAt: new Date(), readyAt: new Date(), servedAt: new Date(), servedBy: 'user_gm' },
        { ...meal, status: 'pending' },
      ]);
    });

    // Selling moved nothing
    expect((await db().select().from(stockMovement)).length).toBe(movementsBefore);

    // The kitchen was issued 10 kg: expected 4 × 0.15 + 20 × 0.2 = 4.6 kg
    as('user_chef');
    const id = await ask([{ itemId: ids.rice, quantity: '10' }]);
    as('user_sk');
    await ok(issueRequisition, { requisitionId: id, lines: [{ itemId: ids.rice, quantity: '10' }] });

    const report = await tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'food_cost', from: TODAY, to: TODAY }));

    expect(report.rows).toEqual([{ item: 'Rice', unit: 'kg', expected: '4600', expected_value: '50600', issued: '10000', issued_value: '110000', difference: '5400', difference_value: '59400' }]);
    expect(report.totals).toEqual({ expected_value: '50600', issued_value: '110000', difference_value: '59400' });

    // The night audit: issued to the kitchen against food revenue (none posted here)
    const data = await tenantTransaction(db(), scope(), tx => nightAuditData(tx, scope(), TODAY));

    expect(data.moneyOut.food).toEqual({ issuedMinor: '110000', revenueMinor: '0', bps: null });
    expect(await db().select().from(folioPosting)).toEqual([]);
  });
});
