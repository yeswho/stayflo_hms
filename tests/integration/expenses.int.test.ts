import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { readFileSync } from 'node:fs';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { updateAccount } from '@/features/accounting/actions';
import { decideExpense, recordBill, recordExpense, reverseExpense, saveExpenseCategory, saveVendor, updatePayablesSettings } from '@/features/payables/actions';
import { getVendor } from '@/features/payables/queries';
import { runReport } from '@/features/reports/service/reports';
import { account, expense, expenseCategory, journalEntry, journalLine, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Quick expenses (Unit 15.2, ADR-043, FR-28.2): recorded and journaled at once up to the approval limit,
// otherwise waiting for a manager; the VAT rules; reversals; categories; the report; the append-only guard.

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

describe('quick expenses (Unit 15.2)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '' };
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const codeAccount = async (code: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code))))[0]!.id;
  const roleAccount = async (key: 'cash' | 'bank') => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.systemKey, key))))[0]!.id;
  const category = async (name: string) => (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ids.pokhara), eq(expenseCategory.name, name))))[0]!.id;
  const journalNet = async (accountId: string) =>
    BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, accountId)))[0]!.net);
  const entries = async () => (await db().select({ n: sql<number>`count(*)::int` }).from(journalEntry).where(eq(journalEntry.propertyId, ids.pokhara)))[0]!.n;
  const spend = async (extra: object = {}) =>
    call(recordExpense, { description: 'Taxi to the bank', categoryId: await category('Transport and taxi'), total: '1200', vat: '0', method: 'cash', vendorId: null, payee: 'Taxi to the bank', payeeTaxId: '', reference: '', note: '', receiptKey: null, ...extra });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd', 'user_fd2', 'user_acc'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd2', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('seeds the categories with the chart, and backfills older properties (migration 0135) idempotently', async () => {
    const seeded = await db().select({ name: expenseCategory.name, nameNe: expenseCategory.nameNe }).from(expenseCategory).where(eq(expenseCategory.propertyId, ids.pokhara));

    expect(seeded).toHaveLength(12);
    expect(seeded).toEqual(expect.arrayContaining([{ name: 'Electricity and water', nameNe: 'बिजुली र पानी' }]));

    await systemTransaction(db(), tx => tx.delete(expenseCategory));
    const migration = readFileSync('migrations/0135_expenses-rls.sql', 'utf8');
    const backfill = migration.split('--> statement-breakpoint').map(s => s.trim()).filter(s => /^(?:--[^\n]*\n)*INSERT INTO expense_category/.test(s));

    expect(backfill).toHaveLength(1);

    for (let i = 0; i < 2; i++) {
      await systemTransaction(db(), tx => tx.execute(sql.raw(backfill[0]!)));
    }

    expect(await db().select({ id: expenseCategory.id }).from(expenseCategory).where(eq(expenseCategory.propertyId, ids.pokhara))).toHaveLength(12);
  });

  it('journals an expense up to the limit at once: Dr the category\'s account, Cr cash', async () => {
    const before = await entries();
    const made = await spend();

    expect(made).toMatchObject({ ok: true, data: { totalMinor: '120000', needsApproval: false } });
    expect(await entries()).toBe(before + 1);
    expect(await journalNet(await codeAccount('5990'))).toBe(120000n);
    expect(await journalNet(await roleAccount('cash'))).toBe(-120000n);
  });

  it('holds an expense above the limit for approval, unjournaled, until a manager approves it', async () => {
    const before = await entries();

    expect(await spend({ total: '7000', method: 'bank', payee: 'Plumber' })).toMatchObject({ ok: false, error: { fieldErrors: { reference: ['required'] } } });

    const made = await spend({ total: '7000', method: 'bank', payee: 'Plumber', reference: 'TXN 88' });

    expect(made).toMatchObject({ ok: true, data: { needsApproval: true } });
    expect(await entries()).toBe(before);

    // The desk can't approve
    expect(await call(decideExpense, { expenseId: made.data.id, approved: true, reason: '' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect(await call(decideExpense, { expenseId: made.data.id, approved: true, reason: '' })).toMatchObject({ ok: true });
    expect(await entries()).toBe(before + 1);
    expect(await journalNet(await roleAccount('bank'))).toBe(-700000n);
    // Once only
    expect(await call(decideExpense, { expenseId: made.data.id, approved: false, reason: 'Too much' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { expenseId: ['decided'] } } });
  });

  it('rejects with a reason and never journals; an approver\'s own large expense is journaled at once', async () => {
    const made = await spend({ total: '9000' });
    as('user_gm');
    const before = await entries();

    expect(await call(decideExpense, { expenseId: made.data.id, approved: false, reason: '' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(decideExpense, { expenseId: made.data.id, approved: false, reason: 'Not ours' })).toMatchObject({ ok: true });
    expect(await entries()).toBe(before);
    expect(await spend({ total: '9000' })).toMatchObject({ ok: true, data: { needsApproval: false } });
    expect(await entries()).toBe(before + 1);
  });

  it('keeps what it was for, and lists a vendor\'s on-the-spot expenses on its page apart from what it is owed', async () => {
    // Nothing is recorded without what it was for
    expect(await spend({ description: '  ' })).toMatchObject({ ok: false, error: { fieldErrors: { description: expect.anything() } } });

    as('user_gm');
    const shop = (await call(saveVendor, { id: null, name: 'Ram Meat Shop', taxId: '', vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 0, defaultAccountId: null, isActive: true })).data.id;
    as('user_fd');
    const groceries = await category('Groceries and vegetables');
    const meat = await spend({ description: 'Meat for dinner', categoryId: groceries, total: '300', vendorId: shop, payee: '' });
    const [row] = await db().select({ description: expense.description, journalEntryId: expense.journalEntryId }).from(expense).where(eq(expense.id, meat.data.id));
    const [entry] = await db().select({ memo: journalEntry.memo }).from(journalEntry).where(eq(journalEntry.id, row!.journalEntryId!));

    expect(row!.description).toBe('Meat for dinner');
    expect(entry!.memo).toBe('Expense · Meat for dinner · Groceries and vegetables');

    // A large one approved, one rejected, one reversed: only the first two were spent
    const party = await spend({ description: 'Goat for the party', categoryId: groceries, total: '7000', vendorId: shop, payee: '' });
    const refused = await spend({ description: 'Mutton, twice', categoryId: groceries, total: '9000', vendorId: shop, payee: '' });
    const typo = await spend({ description: 'Chicken', categoryId: groceries, total: '400', vendorId: shop, payee: '' });

    expect((await call(reverseExpense, { expenseId: typo.data.id, reason: 'Typed twice' })).ok).toBe(true);

    as('user_gm');
    await call(decideExpense, { expenseId: party.data.id, approved: true, reason: '' });
    await call(decideExpense, { expenseId: refused.data.id, approved: false, reason: 'Not ordered' });
    const detail = await getVendor({ ...scope(), userId: 'user_gm', businessDate: TODAY, currency: 'NPR' } as never, shop);

    expect(detail!.spot).toMatchObject({ count: 2, totalMinor: '730000', more: false });
    expect(detail!.spot.rows.map(e => [e.description, e.status])).toEqual([['Chicken', 'reversed'], ['Mutton, twice', 'rejected'], ['Goat for the party', 'approved'], ['Meat for dinner', 'recorded']]);
    // Paid already: the vendor is owed nothing
    expect(detail!.vendor.balanceMinor).toBe('0');
  });

  it('follows the property\'s own limit once set by accounting.manage', async () => {
    expect(await call(updatePayablesSettings, { approvalLimit: '1000' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await call(updatePayablesSettings, { approvalLimit: '1000' })).toMatchObject({ ok: true });

    as('user_fd');

    expect(await spend({ total: '1200' })).toMatchObject({ ok: true, data: { needsApproval: true } });
  });

  it('claims VAT only with the payee\'s tax ID, near the market\'s rate', async () => {
    const supplies = await category('Guest and cleaning supplies');

    expect(await spend({ categoryId: supplies, total: '2260', vat: '260' })).toMatchObject({ ok: false, error: { fieldErrors: { payeeTaxId: ['required_for_vat'] } } });
    expect(await spend({ categoryId: supplies, total: '2260', vat: '200', payeeTaxId: '600000003' })).toMatchObject({ ok: false, error: { fieldErrors: { vat: ['off_rate'] } } });
    expect(await spend({ categoryId: supplies, total: '2260', vat: '2260', payeeTaxId: '600000003' })).toMatchObject({ ok: false, error: { fieldErrors: { vat: ['over_amount'] } } });
    expect(await spend({ categoryId: supplies, total: '2260', vat: '260', payeeTaxId: '600000003' })).toMatchObject({ ok: true });
    expect(await journalNet(await codeAccount('5500'))).toBe(200000n);
    expect(await journalNet(await codeAccount('1200'))).toBe(26000n);

    as('user_acc');
    const unregistered = await call(saveVendor, { id: null, name: 'Tea stall', taxId: '', vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 0, defaultAccountId: null, isActive: true });
    as('user_fd');

    expect(await spend({ categoryId: supplies, total: '1130', vat: '130', vendorId: unregistered.data.id, payee: '' })).toMatchObject({ ok: false, error: { fieldErrors: { vat: ['not_registered'] } } });
  });

  it('refuses a receipt key from another property', async () => {
    expect(await spend({ receiptKey: 'org/org_other/property/00000000-0000-4000-8000-000000000001/receipt/00000000-0000-4000-8000-000000000002.jpg' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { receiptKey: ['invalid'] } } });
    expect(await spend({ receiptKey: `org/${ORG}/property/${ids.pokhara}/receipt/00000000-0000-4000-8000-000000000002.jpg` })).toMatchObject({ ok: true });
  });

  it('reverses a journaled expense: the recorder on the same day, a manager any time, and only once', async () => {
    const mine = await spend();
    const waiting = await spend({ total: '8000' });

    expect(await call(reverseExpense, { expenseId: waiting.data.id, reason: 'Typed twice' })).toMatchObject({ ok: false, error: { fieldErrors: { expenseId: ['not_journaled'] } } });

    as('user_fd2');

    expect(await call(reverseExpense, { expenseId: mine.data.id, reason: 'Typed twice' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    expect(await call(reverseExpense, { expenseId: mine.data.id, reason: 'Typed twice' })).toMatchObject({ ok: true });
    expect(await journalNet(await codeAccount('5990'))).toBe(0n);
    expect(await call(reverseExpense, { expenseId: mine.data.id, reason: 'Again' })).toMatchObject({ ok: false });
  });

  it('keeps expenses append-only', async () => {
    const made = await spend();

    await expect(systemTransaction(db(), tx => tx.update(expense).set({ totalMinor: 1n }).where(eq(expense.id, made.data.id)))).rejects.toThrow();
    await expect(systemTransaction(db(), tx => tx.delete(expense).where(eq(expense.id, made.data.id)))).rejects.toThrow();
  });

  it('reports expenses by category on the day each was journaled, less reversals', async () => {
    await spend();
    await spend({ total: '800' });
    const reversedOne = await spend({ total: '500' });
    await spend({ categoryId: await category('Fuel and gas'), total: '3000' });
    await call(reverseExpense, { expenseId: reversedOne.data.id, reason: 'Wrong amount' });
    await spend({ total: '20000' }); // waiting: not in the report

    const report = await tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'expenses', from: TODAY, to: TODAY }));

    expect(report.rows).toEqual([
      expect.objectContaining({ category: 'Fuel and gas', code: '5610', net: '300000', total: '300000' }),
      expect.objectContaining({ category: 'Transport and taxi', code: '5990', expenses: 2, net: '200000' }),
    ]);
  });

  it('manages categories: expense accounts only, unique names, and an account in use stays on', async () => {
    as('user_acc');

    expect(await call(saveExpenseCategory, { id: null, name: 'Laundry', nameNe: 'लुगा धुने', accountId: await roleAccount('cash'), isActive: true })).toMatchObject({ ok: false, error: { fieldErrors: { accountId: ['not_an_expense_account'] } } });
    expect(await call(saveExpenseCategory, { id: null, name: 'rent', nameNe: '', accountId: await codeAccount('5900'), isActive: true })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });
    expect(await call(saveExpenseCategory, { id: null, name: 'Laundry', nameNe: 'लुगा धुने', accountId: await codeAccount('5500'), isActive: true })).toMatchObject({ ok: true });
    expect(await call(updateAccount, { id: await codeAccount('5610'), name: 'Fuel and gas', isActive: false })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { isActive: ['in_use'], usedBy: ['Fuel and gas'] } } });
  });

  it('takes a category on a bill line only with that category\'s account, and zero VAT on an exempt line', async () => {
    as('user_acc');
    const seller = await call(saveVendor, { id: null, name: 'Sabji Mandi', taxId: '600000004', vatRegistered: true, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 15, defaultAccountId: null, isActive: true });
    const groceries = await category('Groceries and vegetables');
    const bill = async (accountId: string, billNumber: string) => call(recordBill, { vendorId: seller.data.id, billNumber, billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [{ accountId, expenseCategoryId: groceries, description: 'Vegetables', quantity: '10', unitPrice: '100', vat: '0' }] });

    expect(await bill(await codeAccount('5500'), 'S-1')).toMatchObject({ ok: false, error: { fieldErrors: { 'lines.0.accountId': ['category'] } } });
    expect(await bill(await codeAccount('5400'), 'S-1')).toMatchObject({ ok: true, data: { totalMinor: '100000' } });
  });
});
