import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from './tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import * as schema from '@/models/Schema';
import { action } from './action';
import { systemTransaction, tenantTransaction } from './tx';

// Two submissions of the same form racing on real Postgres: the handler's effect must land once,
// and both callers must get the same result. PGlite can't run this, it has a single connection.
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

const renameProperty = action(
  {
    name: 'property.rename',
    scope: 'property',
    permission: 'property.settings.manage',
    input: z.object({ name: z.string() }),
    idempotent: true,
  },
  async ({ ctx, tx, input, audit }) => {
    const [after] = await tx
      .update(schema.property)
      .set({ name: input.name })
      .where(eq(schema.property.id, ctx.propertyId))
      .returning({ name: schema.property.name });
    await audit({ action: 'property.rename', entityType: 'property', entityId: ctx.propertyId, after });
    return after!;
  },
);

describe.skipIf(!TEST_PG_URL)('action() idempotency under concurrency (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up.
  const orgId = `org_pg_${crypto.randomUUID()}`;
  let pool: Pool;
  let propertyId: string;

  beforeAll(async () => {
    pool = await createPgTestPool();
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };

    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [row] = await tx
        .insert(schema.property)
        .values({ orgId, slug: 'kathmandu', name: 'Original', currentBusinessDate: '2026-12-07' })
        .returning({ id: schema.property.id });
      propertyId = row!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('applies the effect once and returns the same result to both concurrent submissions', async () => {
    const idempotencyKey = crypto.randomUUID();
    const call = (name: string) => renameProperty({ input: { name }, propertySlug: 'kathmandu', propertyId, idempotencyKey });

    const [first, second] = await Promise.all([call('First'), call('Second')]);

    expect(first.ok && second.ok).toBe(true);
    expect(second).toEqual(first);

    const audits = await h.db.select().from(schema.auditLog).where(eq(schema.auditLog.orgId, orgId));
    const [stored] = await h.db.select({ name: schema.property.name }).from(schema.property).where(eq(schema.property.id, propertyId));

    expect(audits).toHaveLength(1);
    expect(first).toEqual({ ok: true, data: stored });
  });
});
