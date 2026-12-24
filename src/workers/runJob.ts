import type { JobHandler } from '@/server/jobs';
import type { DbExecutor } from '@/server/tx';
import { and, eq, ne, sql } from 'drizzle-orm';
import { jobRun } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

export type RunJobInput<P = unknown> = {
  /** Idempotency key: the outbox id for relayed jobs. */
  id: string;
  topic: string;
  orgId: string | null;
  payload: P;
  maxAttempts: number;
};

export type RunJobResult = { status: 'succeeded'; result: unknown } | { status: 'skipped' };

/** Called once a job has used its last attempt and is marked dead (the worker reports it to Sentry). */
export type OnDead = (job: { id: string; topic: string; orgId: string | null; attempts: number }, error: unknown) => void;

/** Another delivery of the same job committed first: roll this one's effects back. */
class AlreadySucceeded extends Error {}

/**
 * Runs a handler at most once to success per idempotency key (ARCHITECTURE §8).
 * 1. Records the attempt on job_run. A key that already succeeded is skipped.
 * 2. Runs the handler and marks job_run succeeded in the **same** transaction as its effects, so a crash
 *    in between redoes both, and a concurrent duplicate rolls back.
 * 3. On error, marks the row failed, or dead once `maxAttempts` attempts were recorded (then `onDead` runs),
 *    and rethrows so BullMQ retries.
 */
export async function runJob<P>(db: DbExecutor, job: RunJobInput<P>, handler: JobHandler<P>, onDead?: OnDead): Promise<RunJobResult> {
  const claim = await systemTransaction(db, async (tx) => {
    await tx
      .insert(jobRun)
      .values({ idempotencyKey: job.id, orgId: job.orgId, topic: job.topic, payload: job.payload ?? null })
      .onConflictDoNothing();
    const [row] = await tx.select().from(jobRun).where(eq(jobRun.idempotencyKey, job.id)).for('update');
    if (!row || row.status === 'succeeded') {
      return null;
    }
    const [updated] = await tx
      .update(jobRun)
      .set({ status: 'running', attempts: sql`${jobRun.attempts} + 1`, updatedAt: sql`now()` })
      .where(eq(jobRun.idempotencyKey, job.id))
      .returning({ attempts: jobRun.attempts });
    return updated!;
  });

  if (!claim) {
    return { status: 'skipped' };
  }

  const execute = async (tx: DbExecutor) => {
    const raw = await handler({ tx, orgId: job.orgId, payload: job.payload, jobId: job.id, attempt: claim.attempts });
    const result = JSON.parse(JSON.stringify(raw ?? null));
    const marked = await tx
      .update(jobRun)
      .set({ status: 'succeeded', result, lastError: null, finishedAt: sql`now()`, updatedAt: sql`now()` })
      .where(and(eq(jobRun.idempotencyKey, job.id), ne(jobRun.status, 'succeeded')))
      .returning({ key: jobRun.idempotencyKey });
    if (marked.length === 0) {
      throw new AlreadySucceeded();
    }
    return result;
  };

  try {
    const result = job.orgId
      ? await tenantTransaction(db, { orgId: job.orgId }, execute)
      : await systemTransaction(db, execute);
    return { status: 'succeeded', result };
  } catch (error) {
    if (error instanceof AlreadySucceeded) {
      return { status: 'skipped' };
    }
    const dead = claim.attempts >= job.maxAttempts;
    await systemTransaction(db, tx => tx
      .update(jobRun)
      .set({
        status: dead ? 'dead' : 'failed',
        lastError: error instanceof Error ? error.message : String(error),
        updatedAt: sql`now()`,
      })
      .where(eq(jobRun.idempotencyKey, job.id)));
    if (dead) {
      onDead?.({ id: job.id, topic: job.topic, orgId: job.orgId, attempts: claim.attempts }, error);
    }
    throw error;
  }
}
