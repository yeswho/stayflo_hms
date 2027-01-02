import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { cancelBill, recordBill, saveVendor } from '@/features/payables/actions';
import { runReport } from '@/features/reports/service/reports';
import { countStock, issueStock, receiveOpeningStock, returnStock, saveStockItem, saveStore, transferStock, wasteStock } from '@/features/stores/actions';
import { getCountSheet, getStores } from '@/features/stores/queries';
import { account, businessDay, expenseCategory, journalLine, organization, orgMember, property, propertyMember, stockBalance, stockCountLine, stockMovement } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Stores (Unit 15.4, ADR-043, FR-28.4): a storekeeper receives rice on a vendor's bill, issues it to the
// kitchen and counts the store. Moving average cost, the last unit taking the rounding, stock never below
// zero, transfers without a journal, waste and opening stock, a cancelled bill's stock going back out, the
// reports, permissions and the append-only guard. Inventory in the books always equals the stores' value.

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

describe('stores (Unit 15.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', main: '', bar: '', rice: '', oil: '', vendor: '' };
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
  const codeAccount = async (code: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code))))[0]!.id;
  const journalNet = async (code: string) =>
    BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, await codeAccount(code))))[0]!.net);
  const category = async (name: string) => (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ids.pokhara), eq(expenseCategory.name, name))))[0]!.id;
  const balance = async (storeId: string, itemId: string) => {
    const [row] = await db().select().from(stockBalance).where(and(eq(stockBalance.storeId, storeId), eq(stockBalance.itemId, itemId)));
    return row ? { quantity: row.quantityMilli, value: row.valueMinor } : { quantity: 0n, value: 0n };
  };
  const storesValue = async () => BigInt((await db().select({ v: sql<string>`coalesce(sum(${stockBalance.valueMinor}), 0)::text` }).from(stockBalance))[0]!.v);
  const bill = async (billNumber: string, lines: Array<{ itemId: string; storeId: string; quantity: string; unitPrice: string }>) =>
    ok(recordBill, {
      vendorId: ids.vendor,
      billNumber,
      billDate: TODAY,
      dueDate: '',
      note: '',
      attachmentKey: null,
      lines: await Promise.all(lines.map(async line => ({ accountId: await codeAccount('1300'), description: 'Stock', quantity: line.quantity, unitPrice: line.unitPrice, vat: '0', expenseCategoryId: null, stockItemId: line.itemId, storeId: line.storeId }))),
    });
  const issue = (lines: Array<{ itemId: string; quantity: string }>, storeId = ids.main, department = 'kitchen') => call(issueStock, { storeId, department, note: '', lines });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_sk', 'user_fd', 'user_kit'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(businessDay).values({ ...scope(), businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...scope(), userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { ...scope(), userId: 'user_sk', role: 'storekeeper', grantedBy: 'x' },
        { ...scope(), userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { ...scope(), userId: 'user_kit', role: 'kitchen_staff', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
    });
    as('user_sk');
    ids.main = (await ok(saveStore, { id: null, name: 'Main store', nameNe: 'मुख्य भण्डार', isActive: true })).id;
    ids.bar = (await ok(saveStore, { id: null, name: 'Bar', nameNe: '', isActive: true })).id;
    const groceries = await category('Groceries and vegetables');
    ids.rice = (await ok(saveStockItem, { id: null, name: 'Rice', nameNe: 'चामल', unit: 'kg', expenseCategoryId: groceries, reorderLevel: '20', isActive: true })).id;
    ids.oil = (await ok(saveStockItem, { id: null, name: 'Cooking oil', nameNe: '', unit: 'litre', expenseCategoryId: groceries, reorderLevel: '', isActive: true })).id;
    ids.vendor = (await ok(saveVendor, { id: null, name: 'Annapurna Traders', taxId: '', vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true })).id;
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('receives rice on a vendor\'s bill, issues it to the kitchen at average cost and counts the store', async () => {
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '50', unitPrice: '120' }]);
    await bill('B-2', [{ itemId: ids.rice, storeId: ids.main, quantity: '50', unitPrice: '130' }]);

    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 100000n, value: 1250000n });
    expect(await journalNet('1300')).toBe(1250000n);

    // 30 kg at the average of NPR 125 a kg: Dr Food cost, Cr Inventory
    expect(await issue([{ itemId: ids.rice, quantity: '30' }])).toMatchObject({ ok: true, data: { valueMinor: '375000', lines: 1 } });
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 70000n, value: 875000n });
    expect(await journalNet('5400')).toBe(375000n);

    const [issued] = await db().select().from(stockMovement).where(eq(stockMovement.kind, 'issue'));

    expect(issued).toMatchObject({ quantityMilli: -30000n, valueMinor: -375000n, balanceQuantityMilli: 70000n, balanceValueMinor: 875000n, department: 'kitchen', businessDate: TODAY, createdBy: 'user_sk' });

    // The month-end count finds 68 kg: 2 kg missing at NPR 125, with a reason
    expect(await call(countStock, { storeId: ids.main, reason: '', lines: [{ itemId: ids.rice, counted: '68' }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { reason: ['required', '1'] } } });

    const counted = await ok(countStock, { storeId: ids.main, reason: 'Month-end count', lines: [{ itemId: ids.rice, counted: '68' }, { itemId: ids.oil, counted: '0' }] });

    expect(counted).toMatchObject({ counted: 2, differences: 1, differenceMinor: '-25000' });
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 68000n, value: 850000n });
    expect(await journalNet('5400')).toBe(400000n);
    expect(await db().select().from(stockCountLine)).toHaveLength(2);

    const [adjusted] = await db().select().from(stockMovement).where(eq(stockMovement.kind, 'adjustment'));

    expect(adjusted).toMatchObject({ quantityMilli: -2000n, valueMinor: -25000n, reason: 'Month-end count' });
    expect(await journalNet('1300')).toBe(await storesValue());

    // The page: rice isn't low (68 kg over a reorder level of 20); its movements newest first
    const view = await getStores({ ...scope(), userId: 'user_sk' } as never, { itemId: ids.rice });
    const rice = view.items.find(item => item.id === ids.rice)!;

    expect(rice).toMatchObject({ quantity: '68', valueMinor: '850000', low: false, reorderLevel: '20', held: [{ storeId: ids.main, quantity: '68', valueMinor: '850000' }] });
    expect(view.movements!.rows.map(row => row.kind)).toEqual(['adjustment', 'issue', 'receipt', 'receipt']);
    expect(view.counts[0]).toMatchObject({ store: 'Main store', lines: 2, differenceMinor: '-25000', reason: 'Month-end count', countedBy: 'user_sk' });
  });

  it('refuses an issue of more than the store holds, saying how much there is', async () => {
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '4.5', unitPrice: '100' }]);

    expect(await issue([{ itemId: ids.oil, quantity: '1' }, { itemId: ids.rice, quantity: '5' }])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '0'] } } });
    expect(await issue([{ itemId: ids.rice, quantity: '5' }])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '4.5'] } } });
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 4500n, value: 45000n });
  });

  it('lets the last unit take the rounding, so value reaches zero with quantity', async () => {
    // 0.3 kg for NPR 10.00: a third of it can't be split evenly
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '0.3', unitPrice: '33.34' }]);

    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 300n, value: 1000n });

    const values = [];
    for (let i = 0; i < 3; i++) {
      values.push((await issue([{ itemId: ids.rice, quantity: '0.1' }])).data.valueMinor);
    }

    expect(values).toEqual(['333', '334', '333']);
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 0n, value: 0n });

    // 1.5 litres at 6.67 is 10.005, rounded half up to 10.01; 0.7 of it is 4.67 and the last 0.8 takes 5.34
    await ok(receiveOpeningStock, { storeId: ids.main, note: '', lines: [{ itemId: ids.oil, quantity: '1.5', unitCost: '6.67' }] });
    const oil = [];
    for (const quantity of ['0.7', '0.8']) {
      oil.push((await issue([{ itemId: ids.oil, quantity }])).data.valueMinor);
    }

    expect(oil).toEqual(['467', '534']);
    expect(await balance(ids.main, ids.oil)).toEqual({ quantity: 0n, value: 0n });
    expect(await journalNet('1300')).toBe(0n);
    expect(await call(receiveOpeningStock, { storeId: ids.main, note: '', lines: [{ itemId: ids.oil, quantity: '1', unitCost: '6.675' }] })).toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.unitCost': ['decimals'] } } });
  });

  it('takes unused stock back from a department at the cost it left at, no more than it took', async () => {
    const giveBack = (lines: Array<{ itemId: string; quantity: string }>, department = 'kitchen', storeId = ids.main) => call(returnStock, { storeId, department, note: 'Unopened', lines });
    // 5 kg at NPR 120, then 5 kg at NPR 130; the kitchen takes 3 kg at 120 and 4 kg at the new average of 127.14…
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '5', unitPrice: '120' }]);
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '3' }] });
    await bill('B-2', [{ itemId: ids.rice, storeId: ids.main, quantity: '5', unitPrice: '130' }]);
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '4' }] });
    const taken = -(await db().select({ v: sql<string>`sum(${stockMovement.valueMinor})::text` }).from(stockMovement).where(eq(stockMovement.kind, 'issue')))[0]!.v;

    expect(taken).toBe(36000 + 50857);

    // Nothing the kitchen didn't take, and no more than it took, and nothing to the bar's account
    expect(await giveBack([{ itemId: ids.oil, quantity: '1' }])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['not_issued'] } } });
    expect(await giveBack([{ itemId: ids.rice, quantity: '7.5' }])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_returnable', '7'] } } });
    expect(await giveBack([{ itemId: ids.rice, quantity: '1' }], 'events')).toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.quantity': ['not_issued'] } } });
    expect(await giveBack([{ itemId: ids.rice, quantity: '1' }], 'kitchen', ids.bar)).toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.quantity': ['not_issued'] } } });

    // 2 kg back at the average the kitchen's 7 kg left at (NPR 868.57 / 7): Dr Inventory, Cr Food cost
    const before = { food: await journalNet('5400'), held: await balance(ids.main, ids.rice) };

    expect(await giveBack([{ itemId: ids.rice, quantity: '2' }])).toMatchObject({ ok: true, data: { valueMinor: '24816', lines: 1 } });
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: before.held.quantity + 2000n, value: before.held.value + 24816n });
    expect(await journalNet('5400')).toBe(before.food - 24816n);
    expect(await journalNet('1300')).toBe(await storesValue());

    const [back] = await db().select().from(stockMovement).where(eq(stockMovement.kind, 'issue_return'));

    expect(back).toMatchObject({ quantityMilli: 2000n, valueMinor: 24816n, department: 'kitchen', reason: 'Unopened', businessDate: TODAY });

    // The rest comes back with whatever value is left, so the issues are undone to the paisa
    expect(await giveBack([{ itemId: ids.rice, quantity: '5' }])).toMatchObject({ ok: true, data: { valueMinor: String(86857 - 24816) } });
    expect(await journalNet('5400')).toBe(0n);
    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 10000n, value: 125000n });
    expect(await giveBack([{ itemId: ids.rice, quantity: '0.1' }])).toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.quantity': ['not_issued'] } } });

    // The page offers nothing more to return; the night audit's food cost and consumption net to zero
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '1' }] });
    await ok(returnStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '0.4' }] });
    const view = await getStores({ ...scope(), userId: 'user_sk' } as never);

    expect(view.returnable).toEqual([{ storeId: ids.main, department: 'kitchen', itemId: ids.rice, quantity: '0.6' }]);

    const used = await tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'consumption', from: TODAY, to: TODAY }));

    // 1 kg out, 0.4 kg back: 0.6 kg (in thousandths) at NPR 125
    expect(used).toMatchObject({ rows: [{ department: 'kitchen', item: 'Rice', quantity: '600', value: '7500' }] });
  });

  it('keeps a store that ran out of an item at 0, but not one only counted empty', async () => {
    await ok(receiveOpeningStock, { storeId: ids.main, note: '', lines: [{ itemId: ids.rice, quantity: '5', unitCost: '100' }] });
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '5' }] });
    // Counting the bar's empty shelf of oil moves nothing
    await ok(countStock, { storeId: ids.bar, reason: 'Month-end count', lines: [{ itemId: ids.oil, counted: '0' }] });
    const view = await getStores({ ...scope(), userId: 'user_sk' } as never);

    expect(view.items.find(item => item.id === ids.rice)).toMatchObject({ quantity: '0', held: [{ storeId: ids.main, quantity: '0', valueMinor: '0' }] });
    expect(view.items.find(item => item.id === ids.oil)!.held).toEqual([]);
  });

  it('moves stock between stores at average cost without a journal, and writes waste off with a reason', async () => {
    await bill('B-1', [{ itemId: ids.oil, storeId: ids.main, quantity: '10', unitPrice: '250' }]);
    const lines = (await db().select().from(journalLine)).length;

    expect(await call(transferStock, { fromStoreId: ids.main, toStoreId: ids.main, note: '', lines: [{ itemId: ids.oil, quantity: '1' }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    await ok(transferStock, { fromStoreId: ids.main, toStoreId: ids.bar, note: 'For the bar', lines: [{ itemId: ids.oil, quantity: '4' }] });

    expect(await balance(ids.main, ids.oil)).toEqual({ quantity: 6000n, value: 150000n });
    expect(await balance(ids.bar, ids.oil)).toEqual({ quantity: 4000n, value: 100000n });
    expect((await db().select().from(journalLine)).length).toBe(lines);

    const pair = await db().select().from(stockMovement).where(sql`${stockMovement.transferId} is not null`);

    expect(pair.map(row => [row.kind, row.quantityMilli, row.valueMinor])).toEqual(expect.arrayContaining([['transfer_out', -4000n, -100000n], ['transfer_in', 4000n, 100000n]]));
    expect(new Set(pair.map(row => row.transferId)).size).toBe(1);

    expect(await call(wasteStock, { storeId: ids.bar, reason: '', lines: [{ itemId: ids.oil, quantity: '1' }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    await ok(wasteStock, { storeId: ids.bar, reason: 'Spilled', lines: [{ itemId: ids.oil, quantity: '1' }] });

    expect(await balance(ids.bar, ids.oil)).toEqual({ quantity: 3000n, value: 75000n });
    expect(await journalNet('5400')).toBe(25000n);
    expect(await journalNet('1300')).toBe(await storesValue());
  });

  it('takes opening stock in at its cost against owner\'s equity, and values stock found at the last cost in', async () => {
    await ok(receiveOpeningStock, { storeId: ids.main, note: 'Before StayFlo', lines: [{ itemId: ids.rice, quantity: '10', unitCost: '110' }] });

    expect(await journalNet('1300')).toBe(110000n);
    expect(await journalNet('3000')).toBe(-110000n);

    // All of it used, then a count finds 2 kg: valued at the last cost in
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '10' }] });
    await ok(countStock, { storeId: ids.main, reason: 'Found a sack', lines: [{ itemId: ids.rice, counted: '2' }] });

    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 2000n, value: 22000n });
    expect(await journalNet('1300')).toBe(22000n);
  });

  it('takes a cancelled bill\'s stock back out at today\'s cost, refused once it is used', async () => {
    const first = await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '10', unitPrice: '100' }]);
    const second = await bill('B-2', [{ itemId: ids.rice, storeId: ids.main, quantity: '10', unitPrice: '200' }]);
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '12' }] });

    // 8 kg are left, fewer than the 10 the second bill brought in
    as('user_gm');

    expect(await call(cancelBill, { billId: second.id, reason: 'Entered twice' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { billId: ['over_balance', '8'] } } });

    await bill('B-3', [{ itemId: ids.rice, storeId: ids.main, quantity: '4', unitPrice: '150' }]);
    // 12 kg worth 1200 + 600 = 1800 (NPR 150 a kg); cancelling B-2 takes 10 kg out at 1500, not the 2000 it cost
    await ok(cancelBill, { billId: second.id, reason: 'Entered twice' });

    expect(await balance(ids.main, ids.rice)).toEqual({ quantity: 2000n, value: 30000n });
    expect(await journalNet('1300')).toBe(await storesValue());

    const [returned] = await db().select().from(stockMovement).where(eq(stockMovement.kind, 'return'));

    expect(returned).toMatchObject({ quantityMilli: -10000n, valueMinor: -150000n, billId: second.id });
    expect(first.id).toBeTruthy();
  });

  it('builds the stock on hand, movements and consumption reports from movements', async () => {
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '20', unitPrice: '125' }, { itemId: ids.oil, storeId: ids.bar, quantity: '2', unitPrice: '300' }]);
    await ok(issueStock, { storeId: ids.main, department: 'kitchen', note: '', lines: [{ itemId: ids.rice, quantity: '5' }] });
    await ok(issueStock, { storeId: ids.main, department: 'events', note: 'Wedding lunch', lines: [{ itemId: ids.rice, quantity: '2.5' }] });

    const run = (report: 'stock_on_hand' | 'stock_movements' | 'consumption') => tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report, from: TODAY, to: TODAY }));
    const onHand = await run('stock_on_hand');

    expect(onHand.rows).toEqual([
      { store: 'Bar', item: 'Cooking oil', unit: 'litre', quantity: '2000', average_cost: '30000', value: '60000' },
      { store: 'Main store', item: 'Rice', unit: 'kg', quantity: '12500', average_cost: '12500', value: '156250' },
    ]);
    expect(onHand.totals).toEqual({ value: '216250' });

    const moves = await run('stock_movements');

    expect(moves.rows.map(row => [row.movement, row.department, row.quantity, row.value])).toEqual([
      ['receipt', null, '2000', '60000'],
      ['receipt', null, '20000', '250000'],
      ['issue', 'kitchen', '-5000', '-62500'],
      ['issue', 'events', '-2500', '-31250'],
    ]);

    const used = await run('consumption');

    expect(used.rows).toEqual([
      { department: 'kitchen', item: 'Rice', quantity: '5000', unit: 'kg', value: '62500' },
      { department: 'events', item: 'Rice', quantity: '2500', unit: 'kg', value: '31250' },
    ]);
    expect(used.totals).toEqual({ value: '93750' });
  });

  it('keeps stores to their roles, items and stores to their rules, and movements append-only', async () => {
    await bill('B-1', [{ itemId: ids.rice, storeId: ids.main, quantity: '10', unitPrice: '100' }]);

    as('user_fd');

    expect(await issue([{ itemId: ids.rice, quantity: '1' }])).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_kit');

    expect(await issue([{ itemId: ids.rice, quantity: '1' }])).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call(countStock, { storeId: ids.main, reason: '', lines: [{ itemId: ids.rice, counted: '10' }] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_sk');

    // A store holding stock stays on; a moved item keeps its unit
    expect(await call(saveStore, { id: ids.main, name: 'Main store', nameNe: '', isActive: false })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { isActive: ['holds_stock'] } } });
    expect(await call(saveStockItem, { id: ids.rice, name: 'Rice', nameNe: '', unit: 'packet', expenseCategoryId: await category('Groceries and vegetables'), reorderLevel: '0', isActive: true })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { unit: ['moved'] } } });
    expect(await call(saveStore, { id: null, name: 'main STORE', nameNe: '', isActive: true })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });

    // A store's count lists what it holds or has held; every other active item can be added when found there
    const sheet = await getCountSheet({ ...scope(), userId: 'user_sk' } as never, ids.main);

    expect(sheet!.items.map(item => [item.name, item.expected])).toEqual([['Rice', '10']]);
    expect(sheet!.others.map(item => item.name)).toEqual(['Cooking oil']);

    // The bar never held the main store's rice: nothing to count there, both items to add if found
    const bar = await getCountSheet({ ...scope(), userId: 'user_sk' } as never, ids.bar);

    expect(bar!.items).toEqual([]);
    expect(bar!.others.map(item => item.name)).toEqual(['Cooking oil', 'Rice']);

    await expect(tenantTransaction(db(), scope(), tx => tx.update(stockMovement).set({ reason: 'x' }))).rejects.toThrow();
    await expect(tenantTransaction(db(), scope(), tx => tx.delete(stockMovement))).rejects.toThrow();
    await expect(tenantTransaction(db(), scope(), tx => tx.update(stockBalance).set({ quantityMilli: -1n }))).rejects.toThrow();
    await expect(tenantTransaction(db(), scope(), tx => tx.update(stockBalance).set({ quantityMilli: 0n }))).rejects.toThrow();
  });
});
