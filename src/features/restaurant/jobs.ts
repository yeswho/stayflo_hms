import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { lt, sql } from 'drizzle-orm';
import { guestAccessAttempt } from './schema';
import 'server-only';

/** How long guest QR attempts are kept: well past the longest rate-limit window (ADR-026). */
const KEEP_DAYS = 7;

/**
 * `restaurant.prune_guest_attempts` (platform, daily): deletes guest verify and order attempts older than a
 * week, across tenants. The rate limit only looks back an hour, so nothing it counts is removed.
 */
export const pruneGuestAttempts: JobHandler<TopicPayload<'restaurant.prune_guest_attempts'>> = async ({ tx }) => {
  const removed = await tx
    .delete(guestAccessAttempt)
    .where(lt(guestAccessAttempt.createdAt, sql`now() - make_interval(days => ${KEEP_DAYS})`))
    .returning({ id: guestAccessAttempt.id });
  return { removed: removed.length };
};
