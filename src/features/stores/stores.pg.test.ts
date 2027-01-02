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
import { issueStock, receiveOpeningStock, returnStock, saveStockItem, saveStore, transferStock } from './actions';

// Unit 15.4 on real Postgres (ADR-043): 10 kg of rice, then 8 issues of 3 kg and 4 transfers of 3 kg race
// each other. Each locks the balance before it reads it, so they queue: exactly three go through, the rest
// are refused as more than the store holds, the store never goes below zero, and its value reaches zero only
// with its quantity. Returns take the same lock, so racing ones give back no more than was issued. PGlite can't run this (one connection).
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

describe.skipIf(!TEST_PG_URL)('concurrent stock issues (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', main: '', bar: '', rice: '' };
  let pool: Pool;
  const call = <I>(fn: (c: { propertySlug: string; propertyId: string; idempotencyKey: string; input: I }) => Promise<unknown>, input: I) =>
    fn({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input }) as Promise<{ ok: boolean; data?: any; error?: any }>;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 20 });
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };
    let groceries = '';
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      await seedAccounting(tx, { orgId, propertyId: ids.property });
      const [category] = await tx.select({ id: schema.expenseCategory.id }).from(schema.expenseCategory).where(and(eq(schema.expenseCategory.propertyId, ids.property), eq(schema.expenseCategory.name, 'Groceries and vegetables')));
      groceries = category!.id;
    });
    ids.main = (await call(saveStore, { id: null, name: 'Main store', nameNe: null, isActive: true })).data.id;
    ids.bar = (await call(saveStore, { id: null, name: 'Bar', nameNe: null, isActive: true })).data.id;
    ids.rice = (await call(saveStockItem, { id: null, name: 'Rice', nameNe: null, unit: 'kg', expenseCategoryId: groceries, reorderLevel: '0', isActive: true })).data.id;

    expect((await call(receiveOpeningStock, { storeId: ids.main, note: null, lines: [{ itemId: ids.rice, quantity: '10', unitCost: '33.33' }] })).ok).toBe(true);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('lets exactly three of 12 racing 3 kg movements out of 10 kg through, never below zero', async () => {
    const lines = [{ itemId: ids.rice, quantity: '3' }];
    const moved = await Promise.all([
      ...Array.from({ length: 8 }, () => call(issueStock, { storeId: ids.main, department: 'kitchen', note: null, lines })),
      ...Array.from({ length: 4 }, () => call(transferStock, { fromStoreId: ids.main, toStoreId: ids.bar, note: null, lines })),
    ]);

    expect(moved.filter(r => r.ok)).toHaveLength(3);
    expect(moved.filter(r => !r.ok).every(r => r.error.fieldErrors?.['lines.0.quantity']?.[0] === 'over_balance')).toBe(true);

    const balances = await systemTransaction(h.db, tx => tx.select().from(schema.stockBalance).where(eq(schema.stockBalance.propertyId, ids.property)));
    const main = balances.find(b => b.storeId === ids.main)!;

    expect(main.quantityMilli).toBe(1000n);
    expect(balances.reduce((sum, b) => sum + b.quantityMilli, 0n) + 3000n * BigInt(moved.filter((r, i) => r.ok && i < 8).length)).toBe(10000n);

    // The last kilogram takes whatever value is left
    expect((await call(issueStock, { storeId: ids.main, department: 'kitchen', note: null, lines: [{ itemId: ids.rice, quantity: '1' }] })).ok).toBe(true);

    const [after] = await systemTransaction(h.db, tx => tx.select({ q: schema.stockBalance.quantityMilli, v: schema.stockBalance.valueMinor }).from(schema.stockBalance).where(and(eq(schema.stockBalance.storeId, ids.main), eq(schema.stockBalance.itemId, ids.rice))));

    expect(after).toEqual({ q: 0n, v: 0n });

    const negative = await systemTransaction(h.db, tx => tx.execute(sql`select count(*)::int as n from stock_movement where property_id = ${ids.property} and (balance_quantity_milli < 0 or balance_value_minor < 0)`));

    expect((negative as unknown as { rows: Array<{ n: number }> }).rows[0]!.n).toBe(0);
  });

  it('lets racing returns give back no more than the department took', async () => {
    // The first test emptied the store: 10 kg more, 4 kg of it to events, then six returns of 1.5 kg race
    expect((await call(receiveOpeningStock, { storeId: ids.main, note: null, lines: [{ itemId: ids.rice, quantity: '10', unitCost: '40' }] })).ok).toBe(true);
    expect((await call(issueStock, { storeId: ids.main, department: 'events', note: null, lines: [{ itemId: ids.rice, quantity: '4' }] })).ok).toBe(true);

    const back = await Promise.all(Array.from({ length: 6 }, () => call(returnStock, { storeId: ids.main, department: 'events', note: null, lines: [{ itemId: ids.rice, quantity: '1.5' }] })));

    expect(back.filter(r => r.ok)).toHaveLength(2);
    expect(back.filter(r => !r.ok).every(r => r.error.fieldErrors?.['lines.0.quantity']?.[0] === 'over_returnable')).toBe(true);

    const [net] = await systemTransaction(h.db, tx => tx.select({ q: sql<string>`(-sum(${schema.stockMovement.quantityMilli}))::text` }).from(schema.stockMovement).where(and(eq(schema.stockMovement.propertyId, ids.property), eq(schema.stockMovement.department, 'events'))));

    expect(net!.q).toBe('1000');
  });
});
