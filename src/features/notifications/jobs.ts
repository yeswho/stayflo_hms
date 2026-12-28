import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import 'server-only';

/**
 * `notification` (tenant): delivers one notification. No delivery channel exists yet (email arrives in
 * Unit 10.3), so it records what would be sent in the job's result; the outbox's dedupe key already made
 * it one per alert. Idempotent: it sends nothing.
 */
export const notify: JobHandler<TopicPayload<'notification'>> = async ({ payload }) => ({
  delivered: false,
  reason: 'no_channel',
  kind: payload.kind,
  audience: payload.audience,
});
