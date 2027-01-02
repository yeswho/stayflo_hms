import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { cancelBill, countCash, decideExpense, recordBill, recordExpense, recordVendorCredit, recordVendorPayment, reverseExpense, saveVendor, transferCash, updatePayablesSettings } from '@/features/payables/actions';
import { account, businessDay, expenseCategory, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Tenant isolation of the money-out tables (Units 15.1–15.3, rule 2): each org fills every table through
// the real actions, then reads and writes as the other. The pattern of src/server/rls.int.test.ts.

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

const ORGS = ['org_a', 'org_b'] as const;
const TODAY = '2027-01-10';
const TABLES = ['vendor', 'tds_type', 'purchase_bill', 'purchase_bill_line', 'vendor_payment', 'ap_allocation', 'vendor_credit', 'bill_cancellation', 'expense_category', 'payables_setting', 'expense', 'expense_decision', 'expense_reversal', 'cash_count', 'cash_transfer'];
type Result = { ok: boolean; data?: any; error?: any };

describe('money-out tenant isolation (Units 15.1–15.3)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};

  const fill = async (orgId: string) => {
    const propertyId = ids[orgId]!;
    const call = async (fn: unknown, input: object) => {
      const result = await (fn as (c: object) => Promise<Result>)({ propertySlug: 'kathmandu', propertyId, idempotencyKey: crypto.randomUUID(), input });

      expect(result, JSON.stringify(result.error ?? null)).toMatchObject({ ok: true });

      return result.data;
    };
    const code = async (c: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, propertyId), eq(account.code, c))))[0]!.id;
    const taxi = (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, propertyId), eq(expenseCategory.name, 'Transport and taxi'))))[0]!.id;
    h.session = { userId: `gm_${orgId}`, orgId, orgRole: 'org:member' };
    const seller = await call(saveVendor, { id: null, name: 'Supplier', taxId: '600000002', vatRegistered: true, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true });
    const line = { accountId: await code('5400'), expenseCategoryId: null, description: 'Rice', quantity: '1', unitPrice: '10000', vat: '1300' };
    const kept = await call(recordBill, { vendorId: seller.id, billNumber: 'K-1', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [line] });
    const dropped = await call(recordBill, { vendorId: seller.id, billNumber: 'K-2', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [line] });
    await call(cancelBill, { billId: dropped.id, reason: 'Entered twice' });
    await call(recordVendorCredit, { billId: kept.id, accountId: await code('5400'), creditNumber: 'CN-1', amount: '1000', vat: '130', reason: 'Spoiled' });
    await call(recordVendorPayment, { vendorId: seller.id, method: 'bank', amount: '5000', reference: 'CHQ 1', tdsTypeId: null, tdsBase: '' });
    await call(updatePayablesSettings, { approvalLimit: '1000' });
    const spent = await call(recordExpense, { description: 'Taxi fare', categoryId: taxi, total: '500', vat: '0', method: 'cash', vendorId: null, payee: 'Taxi', payeeTaxId: '', reference: '', note: '', receiptKey: null });
    await call(reverseExpense, { expenseId: spent.id, reason: 'Typed twice' });
    h.session = { userId: `fd_${orgId}`, orgId, orgRole: 'org:member' };
    const waiting = await call(recordExpense, { description: 'Leaking tap', categoryId: taxi, total: '5000', vat: '0', method: 'cash', vendorId: null, payee: 'Plumber', payeeTaxId: '', reference: '', note: '', receiptKey: null });
    h.session = { userId: `gm_${orgId}`, orgId, orgRole: 'org:member' };
    await call(decideExpense, { expenseId: waiting.id, approved: true, reason: '' });
    // The cash drawer (Unit 15.3): the opening count, then a deposit
    await call(countCash, { mode: 'total', total: '20000', reason: null });
    await call(transferCash, { direction: 'deposit', amount: '500', reference: 'SLIP-1', note: null });
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      for (const orgId of ORGS) {
        await tx.insert(organization).values({ id: orgId, name: orgId, clerkUpdatedAt: 1 });
        await tx.insert(orgMember).values(['gm', 'fd'].map(who => ({ orgId, userId: `${who}_${orgId}`, clerkRole: 'org:member', clerkMembershipId: `m_${who}_${orgId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
        const [p] = await tx.insert(property).values({ orgId, slug: 'kathmandu', name: orgId, taxId: '601234567', address: { line1: 'Thamel', city: 'Kathmandu' }, currentBusinessDate: TODAY }).returning({ id: property.id });
        ids[orgId] = p!.id;
        await tx.insert(businessDay).values({ orgId, propertyId: p!.id, businessDate: TODAY });
        await tx.insert(propertyMember).values([
          { orgId, propertyId: p!.id, userId: `gm_${orgId}`, role: 'general_manager', grantedBy: 'x' },
          { orgId, propertyId: p!.id, userId: `fd_${orgId}`, role: 'front_desk', grantedBy: 'x' },
        ]);
        await seedAccounting(tx, { orgId, propertyId: p!.id });
      }
    });
    for (const orgId of ORGS) {
      await fill(orgId);
    }
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('shows each org only its own rows in every money-out table, without a WHERE', async () => {
    for (const table of TABLES) {
      const all = await systemTransaction(db(), tx => tx.execute(sql.raw(`select distinct org_id from ${table} order by org_id`)));

      expect((all as unknown as { rows: unknown[] }).rows, `${table} has rows for both orgs`).toEqual([{ org_id: 'org_a' }, { org_id: 'org_b' }]);

      const seen = await tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.execute(sql.raw(`select distinct org_id from ${table}`)));

      expect((seen as unknown as { rows: unknown[] }).rows, table).toEqual([{ org_id: 'org_a' }]);
    }
  });

  it('refuses writing a row for the other org', async () => {
    const [b] = await systemTransaction(db(), tx => tx.select().from(expenseCategory).where(eq(expenseCategory.orgId, 'org_b')).limit(1));

    await expect(tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.insert(expenseCategory).values({ orgId: 'org_b', propertyId: b!.propertyId, name: 'Smuggled', accountId: b!.accountId }))).rejects.toThrow();

    const moved = await tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.update(expenseCategory).set({ name: 'Taken' }).where(eq(expenseCategory.id, b!.id)).returning({ id: expenseCategory.id }));

    expect(moved).toEqual([]);
  });
});
