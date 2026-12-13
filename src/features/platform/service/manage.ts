import type { RetryOutcome } from '../model';
import type { QueueBroker } from './broker';
import type { AuditEntry } from '@/server/audit';
import type { SchedulerId } from '@/server/schedulers';
import type { TopicPayload } from '@/server/topics';
import type { DbExecutor } from '@/server/tx';
import { and, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { jobRun, outbox } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { SCHEDULERS } from '@/server/schedulers';
import { isTopic, TOPICS } from '@/server/topics';
import 'server-only';

// Superadmin changes from the queue dashboard (FR-17.3). Each one keeps the outbox the only way a job enters
// BullMQ (ADR-017): a retry revives the same job in place or re-arms its outbox row, and "Run now" emits.

type Audit = (entry: AuditEntry) => Promise<void>;

async function requireRedis(broker: QueueBroker) {
  if (!(await broker.ping())) {
    // A failed job still held by Redis can only be revived in place; re-arming its outbox row alone would be
    // dropped by BullMQ as a duplicate id, so refuse instead of reporting a retry that never runs.
    throw new DomainError('CONFLICT', 'Redis is unreachable. Try again once it is back.', { fieldErrors: { redis: ['unreachable'] } });
  }
}

/**
 * Retries failed or dead jobs under their **same** idempotency key, so job_run still guarantees one success.
 * Per key, with its job_run row locked (a worker picking the job up waits for this commit):
 * 1. Redis still holds the job: a failed one goes back to waiting, a delayed one runs now (fresh attempts).
 * 2. Redis doesn't: the outbox row is re-armed and the relay sends it again with the same jobId.
 * 3. Neither (an expired scheduler occurrence): nothing changes, reported as `gone`.
 * job_run returns to `failed` with 0 attempts, so the job gets its full attempt budget again.
 */
export async function retryJobs(tx: DbExecutor, broker: QueueBroker, keys: string[], audit: Audit): Promise<RetryOutcome[]> {
  await requireRedis(broker);
  const outcomes: RetryOutcome[] = [];

  for (const key of [...new Set(keys)]) {
    const [run] = await tx.select().from(jobRun).where(eq(jobRun.idempotencyKey, key)).for('update');
    let outcome: RetryOutcome['outcome'] = 'skipped';

    if (run && (run.status === 'failed' || run.status === 'dead') && isTopic(run.topic)) {
      const [armed] = await tx.select({ id: outbox.id }).from(outbox).where(sql`${outbox.id}::text = ${key}`).for('update');
      const state = await broker.revive(TOPICS[run.topic].queue, key);

      if (state === 'missing' && !armed) {
        outcome = 'gone';
      } else if (state !== 'completed') {
        if (state === 'missing') {
          await tx
            .update(outbox)
            .set({ dispatchedAt: null, availableAt: sql`now()`, attempts: 0, lastError: null })
            .where(eq(outbox.id, armed!.id));
        }
        await tx
          .update(jobRun)
          .set({ status: 'failed', attempts: 0, updatedAt: sql`now()` })
          .where(eq(jobRun.idempotencyKey, key));
        outcome = state === 'missing' ? 'relay' : state;
      }
    }

    await audit({
      action: 'queue.retry',
      entityType: 'job_run',
      entityId: key,
      before: run ? { topic: run.topic, status: run.status, attempts: run.attempts, orgId: run.orgId, lastError: run.lastError } : null,
      after: { outcome },
    });
    outcomes.push({ key, outcome });
  }
  return outcomes;
}

/**
 * Runs a scheduler's job now, through the outbox like any other job (platform event, no org). The dedupe key
 * is per minute, so a double click queues one run.
 */
export async function runSchedulerNow(tx: DbExecutor, id: SchedulerId, audit: Audit, now = new Date()): Promise<{ queued: boolean; topic: string }> {
  const scheduler = SCHEDULERS.find(candidate => candidate.id === id)!;
  const dedupeKey = `manual:${id}:${now.toISOString().slice(0, 16)}`;
  const inserted = await tx.execute(sql`select 1 from ${outbox}
    where coalesce(${outbox.orgId}, '') = '' and ${outbox.topic} = ${scheduler.topic} and ${outbox.dedupeKey} = ${dedupeKey}`);
  const queued = (inserted as unknown as { rows: unknown[] }).rows.length === 0;
  if (queued) {
    await emit(tx, scheduler.topic, {} as TopicPayload<typeof scheduler.topic>, { dedupeKey });
  }
  await audit({ action: 'queue.scheduler_run', entityType: 'scheduler', entityId: id, after: { topic: scheduler.topic, queued, dedupeKey } });
  return { queued, topic: scheduler.topic };
}

/**
 * Makes waiting or backing-off outbox rows due now (after Redis comes back, or to skip a delay). The relay sends
 * them on its next pass; a row it still can't send backs off again from its attempt count.
 */
export async function dispatchNow(tx: DbExecutor, ids: string[], audit: Audit): Promise<{ released: number }> {
  const released = await tx
    .update(outbox)
    .set({ availableAt: sql`now()` })
    .where(and(inArray(outbox.id, ids), isNull(outbox.dispatchedAt), gt(outbox.availableAt, sql`now()`)))
    .returning({ id: outbox.id, topic: outbox.topic });
  await audit({ action: 'queue.dispatch_now', entityType: 'outbox', entityId: ids.length === 1 ? ids[0] : undefined, after: { requested: ids.length, released: released.map(row => row.id) } });
  return { released: released.length };
}
