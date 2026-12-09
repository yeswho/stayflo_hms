import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { sql } from 'drizzle-orm';

/** `system.ping`: proves the pipeline end to end. Reads the database clock through the job's transaction. */
export const systemPing: JobHandler<TopicPayload<'system.ping'>> = async ({ tx, payload, attempt }) => {
  const result = await tx.execute(sql`select now() as at`);
  const [row] = (result as unknown as { rows: { at: string | Date }[] }).rows;
  return { pong: true, note: payload.note ?? null, attempt, at: row ? new Date(row.at).toISOString() : null };
};
