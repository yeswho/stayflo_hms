import type { Pool } from 'pg';
import type { RelayedJob } from './relay';
import type { DbExecutor } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@/models/Schema';
import { emit } from '@/server/outbox';
import { systemTransaction } from '@/server/tx';
import { relayOnce } from './relay';

// Three relays (as three worker replicas would) racing over the same outbox on real Postgres:
// FOR UPDATE SKIP LOCKED must hand each row to exactly one of them. PGlite has a single connection.
describe.skipIf(!TEST_PG_URL)('outbox relay under concurrency (real Postgres)', () => {
  let pool: Pool;
  let db: DbExecutor;
  const runId = crypto.randomUUID();

  beforeAll(async () => {
    pool = await createPgTestPool();
    db = drizzle({ client: pool, schema }) as unknown as DbExecutor;
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('relays every event exactly once across parallel relays', async () => {
    await systemTransaction(db, async (tx) => {
      for (let i = 0; i < 30; i++) {
        await emit(tx, 'system.ping', { note: `${runId}:${i}` });
      }
    });

    const seen: string[] = [];
    // Slow enqueue keeps each relay's rows locked while the others look for work
    const enqueue = async (job: RelayedJob) => {
      await new Promise(resolve => setTimeout(resolve, 20));
      if ((job.payload as { note?: string }).note?.startsWith(runId)) {
        seen.push(job.id);
      }
    };
    const relayUntilEmpty = async () => {
      while ((await relayOnce(db, enqueue, { batchSize: 4 })).dispatched > 0) {
        // keep going
      }
    };

    await Promise.all([relayUntilEmpty(), relayUntilEmpty(), relayUntilEmpty()]);

    expect(seen).toHaveLength(30);
    expect(new Set(seen).size).toBe(30);
  });
});
