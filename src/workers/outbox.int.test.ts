import type { TestDb } from '@tests/support/db';
import type { RelayedJob } from './relay';
import type { RunJobInput } from './runJob';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { jobRun, organization, outbox, property } from '@/models/Schema';
import { emit } from '@/server/outbox';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { relayBackoffSeconds, relayOnce } from './relay';
import { runJob } from './runJob';
import { systemPing } from './systemPing';

const ORG_A = 'org_a';
const ORG_B = 'org_b';

describe('outbox, relay and job_run (Unit 0.7)', () => {
  let t: TestDb;
  const db = () => t.db as unknown as DbExecutor;
  const pgCode = (promise: Promise<unknown>) => promise.then(() => null, (error: { cause?: { code?: string }; code?: string }) => error.cause?.code ?? error.code);
  const pending = () => t.db.select().from(outbox).where(sql`${outbox.dispatchedAt} is null`);

  beforeAll(async () => {
    t = await createTestDb();
  });

  beforeEach(async () => {
    await t.resetDb();
    await t.db.insert(organization).values([{ id: ORG_A, name: 'A', clerkUpdatedAt: 0 }, { id: ORG_B, name: 'B', clerkUpdatedAt: 0 }]);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('emit()', () => {
    it('writes the event with the transaction\'s org, and only if the transaction commits', async () => {
      await tenantTransaction(db(), { orgId: ORG_A }, tx => emit(tx, 'system.ping', { note: 'hello' }));

      await expect(tenantTransaction(db(), { orgId: ORG_A }, async (tx) => {
        await emit(tx, 'system.ping', { note: 'rolled back' });
        throw new Error('business rule failed');
      })).rejects.toThrow('business rule failed');

      expect(await pending()).toEqual([expect.objectContaining({ orgId: ORG_A, topic: 'system.ping', payload: { note: 'hello' } })]);
    });

    it('rejects an event for another org from a tenant transaction (RLS)', async () => {
      expect(await pgCode(tenantTransaction(db(), { orgId: ORG_A }, tx => emit(tx, 'system.ping', {}, { orgId: ORG_B })))).toBe('42501');
    });

    it('gives tenants no way to read or change the outbox', async () => {
      await emit(db(), 'system.ping', {});

      expect(await tenantTransaction(db(), { orgId: ORG_A }, tx => pgCode(tx.select().from(outbox)))).toBe('42501');
    });

    it('drops a duplicate dedupe key per org, while other orgs and platform events keep theirs', async () => {
      for (let i = 0; i < 2; i++) {
        await tenantTransaction(db(), { orgId: ORG_A }, tx => emit(tx, 'system.ping', {}, { dedupeKey: 'audit-2026-12-07' }));
        await tenantTransaction(db(), { orgId: ORG_B }, tx => emit(tx, 'system.ping', {}, { dedupeKey: 'audit-2026-12-07' }));
        await emit(db(), 'system.ping', {}, { dedupeKey: 'audit-2026-12-07' });
        await emit(db(), 'system.ping', {}); // no key: never deduplicated
      }

      const rows = await pending();

      expect(rows.map(r => r.orgId ?? 'platform').sort()).toEqual([ORG_A, ORG_B, 'platform', 'platform', 'platform'].sort());
    });

    it('validates the payload against the topic', async () => {
      await expect(emit(db(), 'system.ping', { note: 'x'.repeat(500) })).rejects.toThrow();
    });
  });

  describe('relayOnce()', () => {
    it('enqueues due events with jobId = outbox id and marks them dispatched', async () => {
      await tenantTransaction(db(), { orgId: ORG_A }, tx => emit(tx, 'system.ping', { note: 'a' }));
      await emit(db(), 'system.ping', { note: 'later' }, { delayMs: 60_000 });
      const enqueue = vi.fn(async (_job: RelayedJob) => {});

      expect(await relayOnce(db(), enqueue)).toEqual({ dispatched: 1, failed: 0 });

      const [row] = await t.db.select().from(outbox).where(eq(outbox.orgId, ORG_A));

      expect(enqueue).toHaveBeenCalledExactlyOnceWith({
        id: row!.id,
        topic: 'system.ping',
        queue: 'default',
        orgId: ORG_A,
        payload: { note: 'a' },
        attempts: 3,
      });
      expect(row!.dispatchedAt).not.toBeNull();
      // The delayed event waits; nothing left to relay now
      expect(await relayOnce(db(), enqueue)).toEqual({ dispatched: 0, failed: 0 });
      expect(enqueue).toHaveBeenCalledTimes(1);
    });

    it('keeps a row pending with backoff when the queue is down, and relays it later', async () => {
      await emit(db(), 'system.ping', {});
      const down = vi.fn(async () => {
        throw new Error('ECONNREFUSED 127.0.0.1:6379');
      });

      expect(await relayOnce(db(), down)).toEqual({ dispatched: 0, failed: 1 });

      const [row] = await pending();

      expect(row).toMatchObject({ attempts: 1, lastError: 'ECONNREFUSED 127.0.0.1:6379' });

      await t.db.update(outbox).set({ availableAt: sql`now()` }); // skip the 5s backoff

      expect(await relayOnce(db(), vi.fn(async () => {}))).toEqual({ dispatched: 1, failed: 0 });
    });

    it('doesn\'t block the batch on an unknown topic', async () => {
      await t.db.insert(outbox).values({ topic: 'legacy.topic', payload: {} });
      await emit(db(), 'system.ping', {});
      const enqueue = vi.fn(async () => {});

      expect(await relayOnce(db(), enqueue)).toEqual({ dispatched: 1, failed: 1 });
      expect(await pending()).toEqual([expect.objectContaining({ topic: 'legacy.topic', lastError: 'Unknown topic legacy.topic' })]);
    });

    it('relays each row once when two relays run at the same time (SKIP LOCKED)', async () => {
      for (let i = 0; i < 5; i++) {
        await emit(db(), 'system.ping', { note: String(i) });
      }
      const seen: string[] = [];
      const enqueue = async (job: RelayedJob) => {
        seen.push(job.id);
      };

      // PGlite serializes connections, so this checks the locking clause runs and nothing is sent twice;
      // true parallelism is covered by relay.pg.test.ts against Postgres.
      await Promise.all([relayOnce(db(), enqueue, { batchSize: 3 }), relayOnce(db(), enqueue, { batchSize: 3 })]);

      expect(seen).toHaveLength(5);
      expect(new Set(seen).size).toBe(5);
    });

    it('backs off exponentially, capped at ten minutes', () => {
      expect([1, 2, 3, 4, 10, 30].map(relayBackoffSeconds)).toEqual([5, 10, 20, 40, 600, 600]);
    });
  });

  describe('runJob()', () => {
    const job = (overrides: Partial<RunJobInput<{ note?: string }>> = {}): RunJobInput<{ note?: string }> =>
      ({ id: crypto.randomUUID(), topic: 'system.ping', orgId: null, payload: { note: 'hi' }, maxAttempts: 3, ...overrides });

    it('runs the handler and records success with its result', async () => {
      const input = job();

      expect(await runJob(db(), input, systemPing)).toEqual({ status: 'succeeded', result: expect.objectContaining({ pong: true, note: 'hi', attempt: 1 }) });
      expect(await t.db.select().from(jobRun).where(eq(jobRun.idempotencyKey, input.id))).toEqual([
        expect.objectContaining({ status: 'succeeded', attempts: 1, result: expect.objectContaining({ pong: true }) }),
      ]);
    });

    it('skips a second delivery of a job that already succeeded', async () => {
      const handler = vi.fn<JobHandler>(async () => 'done');
      const input = job();

      await runJob(db(), input, handler);

      expect(await runJob(db(), input, handler)).toEqual({ status: 'skipped' });
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it('rolls back the handler\'s effects when it fails, and marks the job dead after max attempts', async () => {
      const [hotel] = await t.db.insert(property).values({ orgId: ORG_A, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-07' }).returning();
      const input = job({ orgId: ORG_A, maxAttempts: 3 });
      const failing: JobHandler = async ({ tx }) => {
        await tx.update(property).set({ name: 'half-done' }).where(eq(property.id, hotel!.id));
        throw new Error('gateway timeout');
      };
      const status = async () => (await t.db.select().from(jobRun).where(eq(jobRun.idempotencyKey, input.id)))[0];

      await expect(runJob(db(), input, failing)).rejects.toThrow('gateway timeout');

      expect(await status()).toMatchObject({ status: 'failed', attempts: 1, lastError: 'gateway timeout' });

      await expect(runJob(db(), input, failing)).rejects.toThrow();
      await expect(runJob(db(), input, failing)).rejects.toThrow();

      expect(await status()).toMatchObject({ status: 'dead', attempts: 3 });
      expect((await t.db.select({ name: property.name }).from(property))[0]).toEqual({ name: 'Kathmandu' });
    });

    it('reports a job to onDead only on the attempt that kills it', async () => {
      const input = job({ orgId: ORG_A, maxAttempts: 2 });
      const onDead = vi.fn();
      const failing: JobHandler = async () => {
        throw new Error('gateway timeout');
      };

      await expect(runJob(db(), input, failing, onDead)).rejects.toThrow('gateway timeout');

      expect(onDead).not.toHaveBeenCalled();

      await expect(runJob(db(), input, failing, onDead)).rejects.toThrow('gateway timeout');

      expect(onDead).toHaveBeenCalledTimes(1);
      expect(onDead).toHaveBeenCalledWith({ id: input.id, topic: 'system.ping', orgId: ORG_A, attempts: 2 }, expect.objectContaining({ message: 'gateway timeout' }));
    });

    it('succeeds on a retry after a failure', async () => {
      const input = job();
      const flaky = vi.fn<JobHandler>().mockRejectedValueOnce(new Error('blip')).mockResolvedValue('ok');

      await expect(runJob(db(), input, flaky)).rejects.toThrow('blip');

      expect(await runJob(db(), input, flaky)).toEqual({ status: 'succeeded', result: 'ok' });
      expect((await t.db.select().from(jobRun))[0]).toMatchObject({ status: 'succeeded', attempts: 2, lastError: null });
    });

    it('runs tenant jobs under RLS as the job\'s org', async () => {
      await t.db.insert(property).values([
        { orgId: ORG_A, slug: 'a', name: 'A hotel', currentBusinessDate: '2026-12-07' },
        { orgId: ORG_B, slug: 'b', name: 'B hotel', currentBusinessDate: '2026-12-07' },
      ]);
      const listing: JobHandler = async ({ tx }) => (await tx.select({ name: property.name }).from(property)).map(p => p.name);

      expect(await runJob(db(), job({ orgId: ORG_A }), listing)).toEqual({ status: 'succeeded', result: ['A hotel'] });
    });

    it('rolls back a duplicate delivery that finishes after the first one committed', async () => {
      const input = job();
      await runJob(db(), input, async () => 'first');
      // Simulate a stalled duplicate that claimed the job before the first committed
      await systemTransaction(db(), tx => tx.update(jobRun).set({ status: 'running' }).where(eq(jobRun.idempotencyKey, input.id)));
      const duplicate: JobHandler = async ({ tx }) => {
        // Stands in for the first delivery committing while this one runs
        await tx.update(jobRun).set({ status: 'succeeded' }).where(eq(jobRun.idempotencyKey, input.id));
        await tx.insert(organization).values({ id: 'org_side_effect', name: 'x', clerkUpdatedAt: 0 });
        return 'second';
      };

      expect(await runJob(db(), input, duplicate)).toEqual({ status: 'skipped' });
      expect(await t.db.select().from(organization).where(eq(organization.id, 'org_side_effect'))).toEqual([]);
    });
  });
});
