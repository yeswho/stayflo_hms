import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { recordBill, recordVendorPayment, saveVendor } from './actions';

// Unit 15.1 on real Postgres (ADR-043): 8 payments of 4,000 race for a vendor owed 10,000. Each locks the
// vendor before it reads what is owed, so they queue: exactly two go through and the rest are refused as
// more than is owed, and no bill is ever allocated past its total. PGlite can't run this (one connection).
const h = vi.hoisted(() => ({
  db: undefined as unknown as NodePgDatabase<typeof schema>,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

const TODAY = '2027-01-10';

describe.skipIf(!TEST_PG_URL)('concurrent vendor payments (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', vendor: '', food: '' };
  let pool: Pool;
  const call = <I>(fn: (c: { propertySlug: string; propertyId: string; idempotencyKey: string; input: I }) => Promise<unknown>, input: I) =>
    fn({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input }) as Promise<{ ok: boolean; data?: any; error?: any }>;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 20 });
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      await seedAccounting(tx, { orgId, propertyId: ids.property });
      const [food] = await tx.select({ id: schema.account.id }).from(schema.account).where(and(eq(schema.account.propertyId, ids.property), eq(schema.account.code, '5400')));
      ids.food = food!.id;
    });
    const made = await call(saveVendor, { id: null, name: 'Local Dairy', taxId: null, vatRegistered: false, contactName: null, phone: null, email: null, address: null, paymentTermsDays: 30, defaultAccountId: null, isActive: true });
    ids.vendor = made.data.id;
    for (const [n, price] of [['B-1', '6000'], ['B-2', '4000']] as const) {
      expect((await call(recordBill, { vendorId: ids.vendor, billNumber: n, billDate: TODAY, dueDate: null, note: null, lines: [{ accountId: ids.food, description: 'Milk', quantity: '1', unitPrice: price, vat: '0' }] })).ok).toBe(true);
    }
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('lets exactly two of 8 racing payments of 4,000 through for 10,000 owed, never over-allocating a bill', async () => {
    const paid = await Promise.all(Array.from({ length: 8 }, () => call(recordVendorPayment, { vendorId: ids.vendor, method: 'cash', amount: '4000', reference: null, tdsTypeId: null, tdsBase: null })));

    expect(paid.filter(r => r.ok)).toHaveLength(2);
    expect(paid.filter(r => !r.ok).every(r => r.error.fieldErrors?.amount?.[0] === 'over_balance')).toBe(true);

    const bills = await systemTransaction(h.db, tx => tx
      .select({ total: schema.purchaseBill.totalMinor, allocated: sql<string>`coalesce((select sum(a.amount_minor) from ap_allocation a where a.bill_id = ${schema.purchaseBill.id}), 0)::text` })
      .from(schema.purchaseBill)
      .where(eq(schema.purchaseBill.vendorId, ids.vendor)));

    expect(bills.every(b => BigInt(b.allocated) <= b.total)).toBe(true);
    expect(bills.reduce((sum, b) => sum + BigInt(b.allocated), 0n)).toBe(8_000_00n);
  });
});
