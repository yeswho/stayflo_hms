import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { recordBill, saveVendor } from '@/features/payables/actions';
import { countStock, issueRequisition, issueStock, receiveOpeningStock, requestStock, saveRecipe, saveStockItem, saveStore, transferStock, wasteStock } from '@/features/stores/actions';
import { account, businessDay, chargeCode, expenseCategory, menuCategory, menuItem, organization, orgMember, property, propertyMember, stockItem } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Tenant isolation of the stores tables (Units 15.4–15.5, rule 2): each org fills every table through the real
// actions (a storekeeper's), then reads and writes as the other. The pattern of src/server/rls.int.test.ts.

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
const TABLES = ['store', 'stock_item', 'stock_balance', 'stock_movement', 'stock_count', 'stock_count_line', 'stock_requisition', 'stock_requisition_line', 'recipe', 'recipe_line'];
type Result = { ok: boolean; data?: any; error?: any };

describe('stores tenant isolation (Unit 15.4)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};

  const fill = async (orgId: string) => {
    const propertyId = ids[orgId]!;
    const call = async (fn: unknown, input: object) => {
      const result = await (fn as (c: object) => Promise<Result>)({ propertySlug: 'kathmandu', propertyId, idempotencyKey: crypto.randomUUID(), input });

      expect(result, JSON.stringify(result.error ?? null)).toMatchObject({ ok: true });

      return result.data;
    };
    const inventory = (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, propertyId), eq(account.code, '1300'))))[0]!.id;
    const groceries = (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, propertyId), eq(expenseCategory.name, 'Groceries and vegetables'))))[0]!.id;
    h.session = { userId: `sk_${orgId}`, orgId, orgRole: 'org:member' };
    const main = await call(saveStore, { id: null, name: 'Main store', nameNe: '', isActive: true });
    const bar = await call(saveStore, { id: null, name: 'Bar', nameNe: '', isActive: true });
    const rice = await call(saveStockItem, { id: null, name: 'Rice', nameNe: '', unit: 'kg', expenseCategoryId: groceries, reorderLevel: '10', isActive: true });
    const seller = await call(saveVendor, { id: null, name: 'Supplier', taxId: '', vatRegistered: false, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true });
    await call(recordBill, { vendorId: seller.id, billNumber: 'K-1', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [{ accountId: inventory, expenseCategoryId: null, description: 'Rice', quantity: '20', unitPrice: '120', vat: '0', stockItemId: rice.id, storeId: main.id }] });
    await call(receiveOpeningStock, { storeId: bar.id, note: '', lines: [{ itemId: rice.id, quantity: '1', unitCost: '100' }] });
    await call(issueStock, { storeId: main.id, department: 'kitchen', note: '', lines: [{ itemId: rice.id, quantity: '5' }] });
    await call(transferStock, { fromStoreId: main.id, toStoreId: bar.id, note: '', lines: [{ itemId: rice.id, quantity: '1' }] });
    await call(wasteStock, { storeId: bar.id, reason: 'Spoiled', lines: [{ itemId: rice.id, quantity: '0.5' }] });
    await call(countStock, { storeId: main.id, reason: 'Month end', lines: [{ itemId: rice.id, counted: '13' }] });
    // Unit 15.5: a kitchen request issued in part, and a recipe (as the general manager)
    h.session = { userId: `gm_${orgId}`, orgId, orgRole: 'org:member' };
    const asked = await call(requestStock, { storeId: main.id, note: '', lines: [{ itemId: rice.id, quantity: '3' }] });
    await call(issueRequisition, { requisitionId: asked.id, lines: [{ itemId: rice.id, quantity: '1' }] });
    await call(saveRecipe, { menuItemId: ids[`dish_${orgId}`], portions: 4, lines: [{ itemId: rice.id, quantity: '0.6' }] });
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      for (const orgId of ORGS) {
        await tx.insert(organization).values({ id: orgId, name: orgId, clerkUpdatedAt: 1 });
        await tx.insert(orgMember).values(['sk', 'gm'].map(who => ({ orgId, userId: `${who}_${orgId}`, clerkRole: 'org:member', clerkMembershipId: `m_${who}_${orgId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
        const [p] = await tx.insert(property).values({ orgId, slug: 'kathmandu', name: orgId, taxId: '601234567', address: { line1: 'Thamel', city: 'Kathmandu' }, currentBusinessDate: TODAY }).returning({ id: property.id });
        ids[orgId] = p!.id;
        await tx.insert(businessDay).values({ orgId, propertyId: p!.id, businessDate: TODAY });
        await tx.insert(propertyMember).values([
          { orgId, propertyId: p!.id, userId: `sk_${orgId}`, role: 'storekeeper', grantedBy: 'x' },
          { orgId, propertyId: p!.id, userId: `gm_${orgId}`, role: 'general_manager', grantedBy: 'x' },
        ]);
        await seedAccounting(tx, { orgId, propertyId: p!.id });
        const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, p!.id), eq(chargeCode.code, 'FOOD')));
        const [mains] = await tx.insert(menuCategory).values({ orgId, propertyId: p!.id, name: 'Mains' }).returning({ id: menuCategory.id });
        const [dish] = await tx.insert(menuItem).values({ orgId, propertyId: p!.id, categoryId: mains!.id, name: 'Dal bhat', chargeCodeId: food!.id, priceMinor: 65000n, currency: 'NPR' }).returning({ id: menuItem.id });
        ids[`dish_${orgId}`] = dish!.id;
      }
    });
    for (const orgId of ORGS) {
      await fill(orgId);
    }
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('shows each org only its own rows in every stores table, without a WHERE', async () => {
    for (const table of TABLES) {
      const all = await systemTransaction(db(), tx => tx.execute(sql.raw(`select distinct org_id from ${table} order by org_id`)));

      expect((all as unknown as { rows: unknown[] }).rows, `${table} has rows for both orgs`).toEqual([{ org_id: 'org_a' }, { org_id: 'org_b' }]);

      const seen = await tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.execute(sql.raw(`select distinct org_id from ${table}`)));

      expect((seen as unknown as { rows: unknown[] }).rows, table).toEqual([{ org_id: 'org_a' }]);
    }
  });

  it('refuses writing a row for the other org', async () => {
    const [b] = await systemTransaction(db(), tx => tx.select().from(stockItem).where(eq(stockItem.orgId, 'org_b')).limit(1));

    await expect(tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.insert(stockItem).values({ orgId: 'org_b', propertyId: b!.propertyId, name: 'Smuggled', unit: 'kg', expenseCategoryId: b!.expenseCategoryId }))).rejects.toThrow();

    const moved = await tenantTransaction(db(), { orgId: 'org_a' }, tx => tx.update(stockItem).set({ name: 'Taken' }).where(eq(stockItem.id, b!.id)).returning({ id: stockItem.id }));

    expect(moved).toEqual([]);
  });
});
