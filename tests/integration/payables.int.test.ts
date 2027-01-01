import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { readFileSync } from 'node:fs';
import { createTestDb } from '@tests/support/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { cancelBill, recordBill, recordVendorCredit, recordVendorPayment, saveVendor } from '@/features/payables/actions';
import { runReport } from '@/features/reports/service/reports';
import { account, apAllocation, expenseCategory, journalEntry, journalLine, organization, orgMember, property, propertyMember, purchaseBill, tdsType, vendorPayment } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Accounts payable (Unit 15.1, ADR-043, FR-28.1): vendors, bills with input VAT, payments to the oldest bills
// first with TDS withheld, credit notes, cancelling an unpaid bill, the journal of each, the append-only
// guards and the two reports.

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

describe('accounts payable (Unit 15.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '' };
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const codeAccount = async (code: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code))))[0]!.id;
  const bankAccount = async () => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.systemKey, 'bank'))))[0]!.id;
  /** Σ debit − Σ credit on an account over every journal entry. */
  const journalNet = async (accountId: string) =>
    BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, accountId)))[0]!.net);
  const vendor = async (extra: object = {}) => {
    const saved = await call(saveVendor, { id: null, name: 'Bhatbhateni Supplies', taxId: '600000002', vatRegistered: true, contactName: 'Ram', phone: '9801000001', email: '', address: 'Kathmandu', paymentTermsDays: 30, defaultAccountId: null, isActive: true, ...extra });

    expect(saved).toMatchObject({ ok: true });

    return saved.data.id as string;
  };
  const line = async (extra: object = {}) => ({ accountId: await codeAccount('5400'), description: 'Rice', quantity: '1', unitPrice: '10000', vat: '1300', ...extra });
  const bill = async (vendorId: string, extra: object = {}) =>
    call(recordBill, { vendorId, billNumber: 'INV-1', billDate: TODAY, dueDate: '', note: '', lines: [await line()], ...extra });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd', 'user_acc'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
    });
    as('user_acc');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('seeds the money-out accounts and Nepal\'s TDS types with the chart of accounts', async () => {
    const codes = (await db().select({ code: account.code }).from(account).where(eq(account.propertyId, ids.pokhara))).map(a => a.code);

    expect(codes).toEqual(expect.arrayContaining(['1200', '1300', '2200', '2300', '5110', '5400', '5800', '5990']));

    const tds = await db().select({ name: tdsType.name, rateBps: tdsType.rateBps }).from(tdsType).where(eq(tdsType.propertyId, ids.pokhara));

    expect(tds).toEqual(expect.arrayContaining([{ name: 'Service fee (VAT-registered payee)', rateBps: 150 }, { name: 'House or building rent', rateBps: 1000 }]));
  });

  it('backfills a property set up before Unit 15.1 (migration 0133), and running it again changes nothing', async () => {
    const added = ['1200', '1300', '2300', '5110', '5400', '5410', '5500', '5600', '5610', '5700', '5800', '5900', '5910', '5920', '5990'];
    await systemTransaction(db(), async (tx) => {
      // A property from before Unit 15.1 had no expense categories (Unit 15.2) either
      await tx.delete(expenseCategory);
      await tx.delete(tdsType);
      await tx.delete(account).where(and(eq(account.propertyId, ids.pokhara), inArray(account.code, added)));
    });
    const migration = readFileSync('migrations/0133_payables-rls.sql', 'utf8');
    const backfill = migration.split('--> statement-breakpoint').map(s => s.trim()).filter(s => /^(?:--[^\n]*\n)*INSERT INTO (?:account|tds_type)/.test(s));

    expect(backfill).toHaveLength(3);

    const run = () => systemTransaction(db(), async (tx) => {
      for (const statement of backfill) {
        await tx.execute(sql.raw(statement));
      }
    });
    await run();
    await run();
    const rows = await db().select({ code: account.code, name: account.name, type: account.type }).from(account).where(and(eq(account.propertyId, ids.pokhara), inArray(account.code, added)));

    expect(rows).toHaveLength(added.length);
    expect(rows).toEqual(expect.arrayContaining([{ code: '1200', name: 'Input VAT', type: 'asset' }, { code: '5800', name: 'Salaries and wages', type: 'expense' }]));
    expect(await db().select({ id: tdsType.id }).from(tdsType)).toHaveLength(3);
  });

  it('keeps vendors: unique names, a PAN for VAT, the market\'s tax ID, manage permission', async () => {
    await vendor();

    expect(await call(saveVendor, { id: null, name: 'bhatbhateni supplies', taxId: null, vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });
    expect(await call(saveVendor, { id: null, name: 'Sharma Traders', taxId: null, vatRegistered: true, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true }))
      .toMatchObject({ ok: false, error: { fieldErrors: { taxId: ['required_for_vat'] } } });
    expect(await call(saveVendor, { id: null, name: 'Sharma Traders', taxId: '12345', vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { taxId: expect.any(Array) } } });
    // A default account must be one a bill line can go to, not cash or a ledger
    expect(await call(saveVendor, { id: null, name: 'Sharma Traders', taxId: null, vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: await bankAccount(), isActive: true }))
      .toMatchObject({ ok: false, error: { fieldErrors: { defaultAccountId: ['not_an_expense_account'] } } });

    as('user_fd');

    expect(await call(saveVendor, { id: null, name: 'Sharma Traders', taxId: null, vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true }))
      .toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('records a bill: Dr expense and Input VAT, Cr Accounts payable, due after the terms', async () => {
    const id = await vendor();
    const recorded = await bill(id);

    expect(recorded).toMatchObject({ ok: true, data: { totalMinor: '1130000', dueDate: '2027-02-09' } });
    expect(await journalNet(await codeAccount('5400'))).toBe(10_000_00n);
    expect(await journalNet(await codeAccount('1200'))).toBe(1_300_00n);
    expect(await journalNet(await codeAccount('2200'))).toBe(-11_300_00n);

    const [entry] = await db().select().from(journalEntry).where(eq(journalEntry.source, 'payables'));

    expect(entry).toMatchObject({ businessDate: TODAY, memo: 'Bill INV-1 · Bhatbhateni Supplies' });
  });

  it('works out a line from its quantity and checks its VAT against 13 % to one rupee', async () => {
    const id = await vendor();
    // 2.5 kg at 400 = 1,000; VAT 130 (129.50 off by 0.50 is accepted, 128 is not)
    const ok = await bill(id, { lines: [await line({ quantity: '2.5', unitPrice: '400', vat: '129.50' })] });

    expect(ok).toMatchObject({ ok: true, data: { totalMinor: '112950' } });
    expect(await bill(id, { billNumber: 'INV-2', lines: [await line({ quantity: '2.5', unitPrice: '400', vat: '128' })] }))
      .toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.vat': ['off_rate'] } } });

    const unregistered = await vendor({ name: 'Local Dairy', taxId: null, vatRegistered: false });

    expect(await bill(unregistered, { lines: [await line({ vat: '1300' })] }))
      .toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.vat': ['not_registered'] } } });
    expect(await bill(unregistered, { lines: [await line({ vat: '0' })] })).toMatchObject({ ok: true, data: { totalMinor: '1000000' } });
  });

  it('refuses a bill number twice for one vendor (any case), a future bill date and cash as a line account', async () => {
    const id = await vendor();
    await bill(id);

    expect(await bill(id, { billNumber: 'inv-1' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { billNumber: ['taken'] } } });
    expect(await bill(id, { billNumber: 'INV-2', billDate: '2027-01-11' })).toMatchObject({ ok: false, error: { fieldErrors: { billDate: ['future'] } } });
    expect(await bill(id, { billNumber: 'INV-2', lines: [await line({ accountId: await bankAccount() })] }))
      .toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.accountId': ['not_an_expense_account'] } } });
  });

  it('pays with TDS: Dr Accounts payable, Cr Bank less TDS and TDS payable; the bill is settled', async () => {
    const id = await vendor();
    await bill(id);
    const [service] = await db().select({ id: tdsType.id }).from(tdsType).where(eq(tdsType.rateBps, 150));
    const paid = await call(recordVendorPayment, { vendorId: id, method: 'bank', amount: '11300', reference: 'CHQ 0042', tdsTypeId: service!.id, tdsBase: '10000' });

    expect(paid).toMatchObject({ ok: true, data: { amountMinor: '1130000', tdsMinor: '15000', paidOutMinor: '1115000', allocated: 1 } });
    expect(await journalNet(await codeAccount('2200'))).toBe(0n);
    expect(await journalNet(await bankAccount())).toBe(-11_150_00n);
    expect(await journalNet(await codeAccount('2300'))).toBe(-150_00n);
    expect(await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '1', reference: '', tdsTypeId: null, tdsBase: '' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_balance', '0.00'] } } });
  });

  it('allocates a payment to the oldest bills first, needs a bank reference and payables.pay', async () => {
    const id = await vendor({ taxId: null, vatRegistered: false, name: 'Local Dairy' });
    await bill(id, { billNumber: 'B-2', billDate: '2027-01-05', lines: [await line({ unitPrice: '500', vat: '0' })] });
    await bill(id, { billNumber: 'B-1', billDate: '2027-01-02', lines: [await line({ unitPrice: '300', vat: '0' })] });

    expect(await call(recordVendorPayment, { vendorId: id, method: 'bank', amount: '400', reference: '', tdsTypeId: null, tdsBase: '' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { reference: ['required'] } } });

    as('user_fd');

    expect(await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '400', reference: '', tdsTypeId: null, tdsBase: '' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '400', reference: '', tdsTypeId: null, tdsBase: '' })).toMatchObject({ ok: true });

    const allocations = await db()
      .select({ number: purchaseBill.billNumber, amount: apAllocation.amountMinor })
      .from(apAllocation)
      .innerJoin(purchaseBill, eq(purchaseBill.id, apAllocation.billId))
      .orderBy(purchaseBill.billDate);

    expect(allocations).toEqual([{ number: 'B-1', amount: 300_00n }, { number: 'B-2', amount: 100_00n }]);
  });

  it('takes a credit note off a bill, at most what it still owes, with its VAT', async () => {
    const id = await vendor();
    const made = await bill(id);
    const food = await codeAccount('5400');

    expect(await call(recordVendorCredit, { billId: made.data.id, accountId: food, creditNumber: 'CN-7', amount: '20000', vat: '0', reason: 'Too much' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_open', '11300.00'] } } });
    expect(await call(recordVendorCredit, { billId: made.data.id, accountId: food, creditNumber: 'CN-7', amount: '1000', vat: '130', reason: 'Two bags returned' })).toMatchObject({ ok: true });
    expect(await journalNet(food)).toBe(9_000_00n);
    expect(await journalNet(await codeAccount('1200'))).toBe(1_170_00n);
    expect(await journalNet(await codeAccount('2200'))).toBe(-10_170_00n);
    // What is left to pay is the bill less the credit
    expect(await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '10170.01', reference: '', tdsTypeId: null, tdsBase: '' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_balance', '10170.00'] } } });
  });

  it('cancels only an unpaid bill, reversing its journal entry once', async () => {
    const id = await vendor();
    const first = await bill(id);

    expect(await call(cancelBill, { billId: first.data.id, reason: 'Entered twice' })).toMatchObject({ ok: true });
    expect(await journalNet(await codeAccount('2200'))).toBe(0n);
    expect(await journalNet(await codeAccount('5400'))).toBe(0n);
    expect(await call(cancelBill, { billId: first.data.id, reason: 'Again' })).toMatchObject({ ok: false, error: { fieldErrors: { billId: ['cancelled'] } } });

    const [original] = await db().select({ entry: purchaseBill.journalEntryId }).from(purchaseBill).where(eq(purchaseBill.id, first.data.id));
    const [reversal] = await db().select().from(journalEntry).where(eq(journalEntry.reversesEntryId, original!.entry));

    expect(reversal).toMatchObject({ source: 'payables', memo: 'Bill INV-1 cancelled · Bhatbhateni Supplies' });

    const second = await bill(id, { billNumber: 'INV-2' });
    await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '100', reference: '', tdsTypeId: null, tdsBase: '' });

    expect(await call(cancelBill, { billId: second.data.id, reason: 'Wrong vendor' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { billId: ['settled'] } } });
  });

  it('keeps bills and payments append-only', async () => {
    const id = await vendor();
    await bill(id);
    await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '100', reference: '', tdsTypeId: null, tdsBase: '' });

    await expect(systemTransaction(db(), tx => tx.update(purchaseBill).set({ note: 'changed' }))).rejects.toThrow();
    await expect(systemTransaction(db(), tx => tx.delete(vendorPayment))).rejects.toThrow();
  });

  it('reports vendor aging on a date and purchases by vendor and account', async () => {
    const id = await vendor();
    // Due on 20 December after 30 days' terms, so overdue by the 10th of January
    await bill(id, { billDate: '2026-11-20' });
    await bill(id, { billNumber: 'INV-2', lines: [await line({ accountId: await codeAccount('5600'), description: 'Electricity', unitPrice: '2000', vat: '260' })] });
    await call(recordVendorPayment, { vendorId: id, method: 'cash', amount: '1000', reference: '', tdsTypeId: null, tdsBase: '' });

    const aging = await tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'ap_aging', from: TODAY, to: TODAY }));

    expect(aging.rows).toEqual([expect.objectContaining({ vendor: 'Bhatbhateni Supplies', tax_id: '600000002', days_0_30: '226000', days_31_60: '1030000', total: '1256000', overdue: '1030000' })]);

    const bought = await tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'purchases', from: '2026-11-01', to: TODAY }));

    expect(bought.rows).toEqual([
      { vendor: 'Bhatbhateni Supplies', code: '5400', account: 'Food cost', bills: 1, net: '1000000', vat: '130000', total: '1130000' },
      { vendor: 'Bhatbhateni Supplies', code: '5600', account: 'Utilities', bills: 1, net: '200000', vat: '26000', total: '226000' },
    ]);
    expect(bought.totals).toMatchObject({ bills: 2, net: '1200000', total: '1356000' });
  });
});
