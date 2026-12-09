import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { emit } from '@/server/outbox';
import { ProviderError } from './providers/types';
import { openIntents, settleIntent } from './service/intents';

// Gateway polling (Unit 4.5): a guest may pay and close the page before Khalti sends them back, so a
// scheduler asks about every waiting intent; each check is its own tenant job, idempotent through the
// intent's lock and final states.

const POLL_MS = 2 * 60_000;

/** `payments.poll` (platform, every 2 minutes): one `payments.verify` per waiting intent. */
export const pollIntents: JobHandler<TopicPayload<'payments.poll'>> = async ({ tx }) => {
  const open = await openIntents(tx);
  const bucket = Math.floor(Date.now() / POLL_MS);
  for (const intent of open) {
    await emit(tx, 'payments.verify', { propertyId: intent.propertyId, intentId: intent.id }, { orgId: intent.orgId, dedupeKey: `${intent.id}:${bucket}` });
  }
  return { intents: open.length };
};

/**
 * `payments.verify` (tenant): asks the provider about one intent and posts it if paid. An unreachable
 * provider throws, so BullMQ retries; refused credentials don't get better by retrying, so they return.
 */
export const verifyIntent: JobHandler<TopicPayload<'payments.verify'>> = async ({ tx, orgId, payload }) => {
  try {
    const settled = await settleIntent(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.intentId);
    return settled ? { intentId: settled.id, status: settled.status } : { intentId: payload.intentId, status: 'missing' };
  } catch (error) {
    if (error instanceof ProviderError && error.reason !== 'unavailable') {
      return { intentId: payload.intentId, status: 'unchanged', reason: error.reason };
    }
    throw error;
  }
};
