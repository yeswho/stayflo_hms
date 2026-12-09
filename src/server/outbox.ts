import type { Topic, TopicPayload } from './topics';
import type { DbExecutor } from './tx';
import { sql } from 'drizzle-orm';
import { outbox } from '@/models/Schema';
import { TOPICS } from './topics';
import 'server-only';

/**
 * Queues background work by writing an outbox row in the caller's transaction (ADR-017): the job exists
 * if and only if the business change commits. The worker's relay delivers it to BullMQ; never call
 * `queue.add` from app code.
 *
 * Inside `withTenant()` the row belongs to the transaction's org (RLS checks it). In a system
 * transaction pass `orgId`, or leave it out for a platform event.
 */
export async function emit<T extends Topic>(
  tx: DbExecutor,
  topic: T,
  payload: TopicPayload<T>,
  options: {
    /** Drops a second event with the same org, topic and key (e.g. one night audit per business date). */
    dedupeKey?: string;
    /** Earliest delivery, from now. */
    delayMs?: number;
    orgId?: string;
  } = {},
): Promise<void> {
  const parsed = TOPICS[topic].payload.parse(payload);

  await tx
    .insert(outbox)
    .values({
      topic,
      payload: parsed,
      dedupeKey: options.dedupeKey ?? null,
      ...(options.orgId && { orgId: options.orgId }),
      ...(options.delayMs && { availableAt: sql`now() + make_interval(secs => ${options.delayMs / 1000})` }),
    })
    .onConflictDoNothing();
}
