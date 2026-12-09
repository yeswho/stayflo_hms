import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadKeyring } from '@/libs/KeyringEnv';
import * as schema from '@/models/Schema';
import { encryptSecret } from '@/server/secrets';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { settleIntent } from './service/intents';

// Unit 4.5 on real Postgres: the guest's browser, a retry and the poll job all settle the same paid
// Khalti intent at once. The intent's row lock (and the unique payment_intent_id) must post it once.
const h = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof schema> }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

describe.skipIf(!TEST_PG_URL)('concurrent gateway callbacks (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID().replaceAll('-', '')}`;
  const ids = { property: '', folio: '', intent: '' };
  // The real database keeps earlier runs, and (provider, provider_ref) is unique across orgs
  const pidx = `pidx${crypto.randomUUID().replaceAll('-', '')}`;
  let pool: Pool;
  const http = vi.fn(async () => new Response(JSON.stringify({ pidx, total_amount: 124300, status: 'Completed', transaction_id: 'TXN1' }), { status: 200 }));

  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    pool = await createPgTestPool({ max: 12 });
    h.db = drizzle({ client: pool, schema });
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-07' }).returning({ id: schema.property.id });
      ids.property = p!.id;
      const [f] = await tx.insert(schema.folio).values({ orgId, propertyId: ids.property, payeeType: 'company', payeeName: 'Walk-in' }).returning({ id: schema.folio.id });
      ids.folio = f!.id;
      await tx.insert(schema.paymentGateway).values({ orgId, propertyId: ids.property, provider: 'khalti', enabled: true, testMode: true, updatedBy: 'seed' });
      const sealed = encryptSecret(loadKeyring()!, `${ids.property}/khalti.credentials`, JSON.stringify({ secretKey: 'test_secret_key_0123456789' }));
      await tx.insert(schema.propertySecret).values({ orgId, propertyId: ids.property, name: 'khalti.credentials', ...sealed, updatedBy: 'seed' });
      const [i] = await tx.insert(schema.paymentIntent).values({ orgId, propertyId: ids.property, folioId: ids.folio, provider: 'khalti', amountMinor: 124300n, currency: 'NPR', status: 'pending', testMode: true, providerRef: pidx, createdBy: 'seed' }).returning({ id: schema.paymentIntent.id });
      ids.intent = i!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('posts one payment when ten settle the same paid intent at once', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () =>
      tenantTransaction(h.db, { orgId }, tx => settleIntent(tx, { orgId }, ids.intent, { http, expectRef: pidx }))));

    expect(results.map(r => r?.status)).toEqual(Array.from({ length: 10 }).fill('succeeded'));

    const payments = await systemTransaction(h.db, tx => tx.select().from(schema.payment).where(eq(schema.payment.folioId, ids.folio)));

    expect(payments).toHaveLength(1);
    // Only the first asked Khalti; the rest found it settled
    expect(http).toHaveBeenCalledTimes(1);
  });
});
