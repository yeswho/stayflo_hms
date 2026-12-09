import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { journalizeBusinessDate } from './service/journal';
import { seedAccounting } from './service/seed';

// Unit 4.7 on real Postgres: night audit and an accountant journalize the same day at once. The posting
// row locks must let one of them write the entry and leave the other nothing to do.
const h = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof schema> }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

describe.skipIf(!TEST_PG_URL)('concurrent journal runs (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID().replaceAll('-', '')}`;
  const scope = { orgId, propertyId: '' };
  let pool: Pool;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 8 });
    h.db = drizzle({ client: pool, schema });
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-07' }).returning({ id: schema.property.id });
      scope.propertyId = p!.id;
      await seedAccounting(tx, scope);
      const [food] = await tx.select({ id: schema.chargeCode.id }).from(schema.chargeCode).where(eq(schema.chargeCode.propertyId, scope.propertyId)).limit(1);
      const [f] = await tx.insert(schema.folio).values({ orgId, propertyId: scope.propertyId, payeeType: 'company', payeeName: 'Walk-in' }).returning({ id: schema.folio.id });
      await tx.insert(schema.folioPosting).values(Array.from({ length: 50 }, (_, i) => ({ orgId, propertyId: scope.propertyId, folioId: f!.id, businessDate: '2026-12-07', kind: 'charge' as const, chargeCodeId: food!.id, unitAmountMinor: BigInt(100 + i), amountMinor: BigInt(100 + i), currency: 'NPR', description: 'Charge', createdBy: 'seed' })));
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('writes one entry when four runs journalize the same day at once', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () =>
      tenantTransaction(h.db, { orgId }, tx => journalizeBusinessDate(tx, scope, '2026-12-07', 'test'))));

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(results.find(Boolean)).toMatchObject({ postings: 50 });

    const entries = await systemTransaction(h.db, tx => tx.select().from(schema.journalEntry).where(eq(schema.journalEntry.orgId, orgId)));

    expect(entries).toHaveLength(1);
  });
});
