import type { TestDb } from '@tests/support/db';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { recordArPayment, saveCompanyAccount, transferToCityLedger } from '@/features/city-ledger/actions';
import { createHouseAccount, postCharge, recordPayment, refundPayment } from '@/features/folio/actions';
import { loadPrechecks } from '@/features/night-audit/service/prechecks';
import { STEP_RUNNERS } from '@/features/night-audit/service/steps';
import { countCash, recordBill, recordExpense, recordVendorPayment, reverseExpense, saveVendor, transferCash } from '@/features/payables/actions';
import { cashPosition } from '@/features/payables/service/cash';
import { dayMoney } from '@/features/reports';
import { advanceBusinessDay } from '@/features/tenancy';
import { account, businessDay, cashCount, cashTransfer, chargeCode, dailyStat, expenseCategory, journalLine, organization, orgMember, payment, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The cash drawer (Unit 15.3, ADR-043, FR-28.3): the opening count, the expected amount from every feature's
// cash since the last count, differences journaled with a reason, bank transfers, the night audit's
// pre-checks, statistics and report figures, and the append-only guard.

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

describe('the cash drawer (Unit 15.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '' };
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
  const roleAccount = async (key: 'cash' | 'bank') => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.systemKey, key))))[0]!.id;
  const journalNet = async (accountId: string) =>
    BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, accountId)))[0]!.net);
  const taxi = async () => (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ids.pokhara), eq(expenseCategory.name, 'Transport and taxi'))))[0]!.id;
  const spend = async (total: string, extra: object = {}) =>
    ok(recordExpense, { description: 'Taxi fare', categoryId: await taxi(), total, vat: '0', method: 'cash', vendorId: null, payee: 'Taxi', payeeTaxId: '', reference: '', note: '', receiptKey: null, ...extra });
  const count = (total: string, reason: string | null = null) => call(countCash, { mode: 'total', total, reason });
  const position = () => tenantTransaction(db(), scope(), tx => cashPosition(tx, scope()));
  /** The property moves on to the next business date (what the night audit's close step does). */
  const nextDay = async () => {
    await systemTransaction(db(), async (tx) => {
      const [p] = await tx.select({ date: property.currentBusinessDate }).from(property).where(eq(property.id, ids.pokhara));
      const next = addDays(p!.date, 1);
      await advanceBusinessDay(tx, scope(), p!.date, 'auditing', 'user_na');
      await advanceBusinessDay(tx, scope(), p!.date, 'closed', 'user_na');
      await tx.update(property).set({ currentBusinessDate: next }).where(eq(property.id, ids.pokhara));
      await tx.insert(businessDay).values({ ...scope(), businessDate: next });
    });
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd', 'user_na'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(businessDay).values({ ...scope(), businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...scope(), userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { ...scope(), userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { ...scope(), userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('sets the starting cash with the first count: nothing expected, no journal, once a business date', async () => {
    const lines = (await db().select().from(journalLine)).length;

    expect(await count('20000')).toMatchObject({ ok: true, data: { opening: true, expectedMinor: '2000000', countedMinor: '2000000', differenceMinor: '0' } });
    expect((await db().select().from(journalLine)).length).toBe(lines);
    expect(await count('20000')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { businessDate: ['counted'] } } });

    const [row] = await db().select().from(cashCount);

    expect(row).toMatchObject({ businessDate: TODAY, previousCountId: null, countedMinor: 2000000n, reason: null, journalEntryId: null, countedBy: 'user_fd' });
  });

  it('expects the last count plus the cash every feature recorded since: folios, companies, expenses, vendors and the bank', async () => {
    await count('20000');
    as('user_gm');
    // Folio: a cash payment, a card payment (not the drawer's), and a cash refund
    const house = await ok(createHouseAccount, { payeeName: 'Walk-in', payeePan: null });
    const [misc] = await db().select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids.pokhara), eq(chargeCode.code, 'MISC')));
    await ok(postCharge, { folioId: house.id, chargeCodeId: misc!.id, quantity: 1, unitPrice: '10000', taxInclusive: false, description: null });
    await ok(recordPayment, { folioId: house.id, method: 'cash', amount: '5000', currency: 'NPR', fxRate: null, reference: null, cardLast4: null });
    await ok(recordPayment, { folioId: house.id, method: 'card_terminal', amount: '3000', currency: 'NPR', fxRate: null, reference: null, cardLast4: '4242' });
    const [cash] = await db().select({ id: payment.id }).from(payment).where(eq(payment.method, 'cash'));
    await ok(refundPayment, { folioId: house.id, paymentId: cash!.id, method: 'cash', amount: '1000', reference: null, reason: 'Overpaid' });
    // A company pays cash on account
    const company = await ok(saveCompanyAccount, { id: null, name: 'Everest Treks', taxId: '600000001', email: '', address: '', contactName: '', creditLimit: '', paymentTermsDays: 30, isActive: true });
    const billed = await ok(createHouseAccount, { payeeName: 'Everest Treks group', payeePan: null });
    await ok(postCharge, { folioId: billed.id, chargeCodeId: misc!.id, quantity: 1, unitPrice: '10000', taxInclusive: false, description: null });
    await ok(transferToCityLedger, { folioId: billed.id, companyAccountId: company.id });
    await ok(recordArPayment, { companyAccountId: company.id, method: 'cash', amount: '2500', reference: null, allocations: null });
    // Expenses: cash ones count, a bank one doesn't; a reversed one comes back
    await spend('1200');
    await spend('800', { method: 'bank', reference: 'TRF-1' });
    const typo = await spend('700');
    await ok(reverseExpense, { expenseId: typo.id, reason: 'Typed twice' });
    // A vendor paid in cash
    const seller = await ok(saveVendor, { id: null, name: 'Sabji Pasal', taxId: null, vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 0, defaultAccountId: null, isActive: true });
    await ok(recordBill, { vendorId: seller.id, billNumber: 'S-1', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [{ accountId: await codeAccount('5400'), expenseCategoryId: null, description: 'Vegetables', quantity: '1', unitPrice: '3000', vat: '0' }] });
    await ok(recordVendorPayment, { vendorId: seller.id, method: 'cash', amount: '3000', reference: null, tdsTypeId: null, tdsBase: '' });
    // The bank
    await ok(transferCash, { direction: 'deposit', amount: '4000', reference: 'SLIP-1', note: null });
    await ok(transferCash, { direction: 'withdrawal', amount: '1000', reference: null, note: 'Change for the weekend' });

    const now = await position();

    expect(now.parts).toEqual({
      guestPaymentsMinor: 500000n,
      companyPaymentsMinor: 250000n,
      expensesReversedMinor: 70000n,
      refundsMinor: 100000n,
      expensesMinor: 190000n,
      vendorPaymentsMinor: 300000n,
      depositsMinor: 400000n,
      withdrawalsMinor: 100000n,
    });
    // 20,000 + 5,000 + 2,500 + 700 − 1,000 − 1,900 − 3,000 − (4,000 − 1,000)
    expect(now.expectedMinor).toBe(1930000n);

    await nextDay();
    as('user_fd');

    expect(await count('19300')).toMatchObject({ ok: true, data: { opening: false, expectedMinor: '1930000', differenceMinor: '0' } });

    const [today] = await db().select().from(cashCount).where(eq(cashCount.businessDate, addDays(TODAY, 1)));

    expect(today).toMatchObject({ openingMinor: 2000000n, cashInMinor: 820000n, cashOutMinor: 590000n, bankedMinor: 300000n, journalEntryId: null });
  });

  it('needs a reason for a difference and journals it to Cash over and short', async () => {
    await count('10000');
    await nextDay();

    expect(await count('9800')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { reason: ['required'], difference: ['-200.00'] } } });

    const short = await count('9800', 'Change given wrongly');

    expect(short).toMatchObject({ ok: true, data: { differenceMinor: '-20000' } });
    expect(await journalNet(await codeAccount('5110'))).toBe(20000n);
    expect(await journalNet(await roleAccount('cash'))).toBe(-20000n);

    // Over the next day: the other way round
    await nextDay();

    expect(await count('9900', 'A tip left in the drawer')).toMatchObject({ ok: true, data: { differenceMinor: '10000' } });
    expect(await journalNet(await codeAccount('5110'))).toBe(10000n);
  });

  it('leaves cash recorded after the count to the next count, and rolls an uncounted day into it', async () => {
    await count('10000');
    await spend('1000');
    await nextDay();
    await spend('500');
    await nextDay();

    // Nobody counted yesterday: today's count expects both expenses
    expect(await count('8500')).toMatchObject({ ok: true, data: { expectedMinor: '850000', differenceMinor: '0' } });
  });

  it('counts by note, only the market\'s notes, with the coins as one amount', async () => {
    expect(await call(countCash, { mode: 'notes', notes: [{ valueMinor: 200000, quantity: 1 }], coins: '0', reason: null }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { 'notes.0.valueMinor': ['unknown_note'] } } });

    const made = await call(countCash, { mode: 'notes', notes: [{ valueMinor: 100000, quantity: 3 }, { valueMinor: 50000, quantity: 2 }, { valueMinor: 10000, quantity: 0 }], coins: '45.50', reason: null });

    expect(made).toMatchObject({ ok: true, data: { countedMinor: '404550' } });

    const [row] = await db().select().from(cashCount);

    expect(row).toMatchObject({ coinsMinor: 4550n, notes: [{ valueMinor: '100000', quantity: 3 }, { valueMinor: '50000', quantity: 2 }] });
  });

  it('takes cash to the bank with its slip, never more than the drawer holds, journaled; not for the front desk', async () => {
    await count('5000');

    expect(await call(transferCash, { direction: 'deposit', amount: '1000', reference: 'SLIP-1', note: null })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect(await call(transferCash, { direction: 'deposit', amount: '1000', reference: '', note: null })).toMatchObject({ ok: false, error: { fieldErrors: { reference: ['required'] } } });
    expect(await call(transferCash, { direction: 'deposit', amount: '6000', reference: 'SLIP-1', note: null })).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_cash'], expected: ['5000.00'] } } });
    expect(await call(transferCash, { direction: 'deposit', amount: '4000', reference: 'SLIP-1', note: null })).toMatchObject({ ok: true, data: { amountMinor: '400000' } });
    expect(await journalNet(await roleAccount('bank'))).toBe(400000n);
    expect(await journalNet(await roleAccount('cash'))).toBe(-400000n);
    expect(await db().select().from(cashTransfer)).toHaveLength(1);
  });

  it('keeps counts and transfers append-only, and counts no more once the day\'s audit has started', async () => {
    await count('5000');
    as('user_gm');
    await ok(transferCash, { direction: 'withdrawal', amount: '100', reference: null, note: null });

    await expect(systemTransaction(db(), tx => tx.update(cashCount).set({ countedMinor: 1n }))).rejects.toThrow();
    await expect(systemTransaction(db(), tx => tx.delete(cashTransfer))).rejects.toThrow();

    await nextDay();
    await systemTransaction(db(), tx => advanceBusinessDay(tx, scope(), addDays(TODAY, 1), 'auditing', 'user_na'));

    expect(await count('5100')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { businessDate: ['auditing'] } } });
  });

  it('lists expenses waiting for approval and an uncounted drawer in the night audit pre-checks', async () => {
    const waiting = await spend('7000', { payee: 'Ram Plumbing' });
    const checks = () => tenantTransaction(db(), scope(), tx => loadPrechecks(tx, scope(), TODAY));

    expect((await checks()).expense_waiting).toEqual([{ id: waiting.id, description: 'Taxi fare', payee: 'Ram Plumbing', category: 'Transport and taxi', totalMinor: '700000', businessDate: TODAY, acknowledged: null }]);
    expect((await checks()).cash_count).toEqual([{ id: ids.pokhara, businessDate: TODAY, acknowledged: null }]);

    await count('0');

    expect((await checks()).cash_count).toEqual([]);
  });

  it('writes the day\'s money out into its statistics, again on a rerun, and gives the report\'s figures', async () => {
    as('user_gm');
    await spend('1200');
    const seller = await ok(saveVendor, { id: null, name: 'Bhatbhateni', taxId: '600000002', vatRegistered: true, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true });
    await ok(recordBill, { vendorId: seller.id, billNumber: 'B-1', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [{ accountId: await codeAccount('5400'), expenseCategoryId: null, description: 'Rice', quantity: '1', unitPrice: '10000', vat: '1300' }] });
    await ok(recordVendorPayment, { vendorId: seller.id, method: 'bank', amount: '5000', reference: 'CHQ-1', tdsTypeId: null, tdsBase: '' });
    await count('20000');

    const ctx = { ...scope(), businessDate: TODAY, userId: 'user_na' } as TenantContext;
    for (let run = 0; run < 2; run++) {
      await tenantTransaction(db(), scope(), tx => STEP_RUNNERS.statistics(tx, { ctx, audit: async () => {}, runId: crypto.randomUUID() }));
    }
    const stats = await db().select().from(dailyStat);

    expect(stats).toHaveLength(1);
    expect(stats[0]).toMatchObject({ expensesMinor: 120000n, billsMinor: 1130000n, vendorPaidMinor: 500000n });

    const money = await tenantTransaction(db(), scope(), tx => dayMoney(tx, scope(), TODAY));

    // No revenue that day: the estimate is minus the expense and the bill before VAT
    expect(money).toEqual({ paymentsNetMinor: '0', expensesMinor: '120000', vendorPaidMinor: '500000', billsMinor: '1130000', profitMinor: '-1120000', cashDifferenceMinor: null, cashCounted: true });
  });
});
