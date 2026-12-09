import type { QueueName, Topic } from '@/server/topics';
import type { DbExecutor } from '@/server/tx';
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { outbox } from '@/models/Schema';
import { isTopic, TOPICS } from '@/server/topics';
import { systemTransaction } from '@/server/tx';

export type RelayedJob = {
  /** The outbox id; also the BullMQ jobId and the job_run idempotency key. */
  id: string;
  topic: Topic;
  queue: QueueName;
  orgId: string | null;
  payload: unknown;
  attempts: number;
};

export type Enqueue = (job: RelayedJob) => Promise<void>;

/** Backoff after a failed relay attempt: 5s, 10s, 20s … capped at 10 minutes. */
export function relayBackoffSeconds(attempts: number): number {
  return Math.min(5 * 2 ** Math.max(attempts - 1, 0), 600);
}

/**
 * Moves due outbox rows to the queue (ARCHITECTURE §8). Rows are locked `FOR UPDATE SKIP LOCKED`, so
 * several worker replicas can relay at once without sending a row twice. If the process dies after
 * enqueueing but before commit, the row is relayed again and BullMQ drops it by jobId; job_run catches the rest.
 */
export async function relayOnce(db: DbExecutor, enqueue: Enqueue, options: { batchSize?: number } = {}) {
  return systemTransaction(db, async (tx) => {
    const rows = await tx
      .select()
      .from(outbox)
      .where(and(isNull(outbox.dispatchedAt), lte(outbox.availableAt, sql`now()`)))
      .orderBy(asc(outbox.availableAt))
      .limit(options.batchSize ?? 100)
      .for('update', { skipLocked: true });

    const dispatched: string[] = [];
    let failed = 0;

    for (const row of rows) {
      try {
        if (!isTopic(row.topic)) {
          throw new Error(`Unknown topic ${row.topic}`);
        }
        const definition = TOPICS[row.topic];
        await enqueue({ id: row.id, topic: row.topic, queue: definition.queue, orgId: row.orgId, payload: row.payload, attempts: definition.attempts });
        dispatched.push(row.id);
      } catch (error) {
        failed++;
        const attempts = row.attempts + 1;
        await tx
          .update(outbox)
          .set({
            attempts,
            lastError: error instanceof Error ? error.message : String(error),
            availableAt: sql`now() + make_interval(secs => ${relayBackoffSeconds(attempts)})`,
          })
          .where(eq(outbox.id, row.id));
      }
    }

    if (dispatched.length > 0) {
      await tx.update(outbox).set({ dispatchedAt: sql`now()` }).where(inArray(outbox.id, dispatched));
    }

    return { dispatched: dispatched.length, failed };
  });
}
