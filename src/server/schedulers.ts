import type { QueueName, Topic } from './topics';
import { TOPICS } from './topics';

// Repeatable BullMQ jobs (ARCHITECTURE §8). The worker upserts them at start-up; the platform queue dashboard
// (/admin/queues) lists them next to what Redis holds, and can run one now through the outbox.

export type SchedulerDefinition = { id: string; queue: QueueName; topic: Topic; pattern: string; tz: 'UTC' };

export const SCHEDULERS = [
  // 00:30 UTC (06:15 in Kathmandu); also once at startup, so a fresh deployment fills the horizon
  { id: 'inventory.materialize:daily', queue: 'default', topic: 'inventory.materialize_all', pattern: '30 0 * * *', tz: 'UTC' },
  // Gateway intents a guest paid without coming back through the callback (Unit 4.5)
  { id: 'payments.poll', queue: 'payments', topic: 'payments.poll', pattern: '*/2 * * * *', tz: 'UTC' },
  // Scheduled night audits: properties whose night_audit_time has passed, in their own time zone (Unit 4.11)
  { id: 'night_audit.tick', queue: 'night-audit', topic: 'night_audit.tick', pattern: '* * * * *', tz: 'UTC' },
  // Guest QR attempts past their week (Unit 5.7); 21:00 UTC is 02:45 in Kathmandu
  { id: 'restaurant.prune_guest_attempts:daily', queue: 'default', topic: 'restaurant.prune_guest_attempts', pattern: '0 21 * * *', tz: 'UTC' },
  // Full channel resync, the one a day Channex allows, off-peak: 20:30 UTC is 02:15 in Kathmandu (Unit 9.3)
  // OTA bookings whose webhook never came (Unit 9.4)
  { id: 'channel.pull_all', queue: 'channels', topic: 'channel.pull_all', pattern: '*/2 * * * *', tz: 'UTC' },
  // Changes the debounced push missed (Unit 9.3)
  { id: 'channel.sweep', queue: 'channels', topic: 'channel.sweep', pattern: '* * * * *', tz: 'UTC' },
  // Channels failing for 15 minutes and OTA bookings waiting for 30 notify GMs (Unit 9.5)
  { id: 'channel.alerts', queue: 'channels', topic: 'channel.alerts', pattern: '*/5 * * * *', tz: 'UTC' },
  // NRB's rates for groups with the feed on (Unit 11.4); 06:00 UTC is 11:45 in Kathmandu, after NRB publishes
  { id: 'fx.nrb_all:daily', queue: 'default', topic: 'fx.nrb_all', pattern: '0 6 * * *', tz: 'UTC' },
  // Group blocks past their release date give their unpicked rooms back; deposit reminders (Unit 12.1)
  { id: 'group_block.sweep:hourly', queue: 'default', topic: 'group_block.sweep', pattern: '15 * * * *', tz: 'UTC' },
  // Prices follow occupancy and lead time under each property's pricing rules (Unit 12.3)
  { id: 'pricing.sweep:hourly', queue: 'default', topic: 'pricing.sweep', pattern: '25 * * * *', tz: 'UTC' },
  { id: 'channel.resync_all:daily', queue: 'channels', topic: 'channel.resync_all', pattern: '30 20 * * *', tz: 'UTC' },
] as const satisfies readonly SchedulerDefinition[];

export type SchedulerId = (typeof SCHEDULERS)[number]['id'];

/** BullMQ options of every job: relayed ones (jobId = outbox id) and scheduler occurrences. */
export function jobOptions(topic: Topic) {
  return {
    attempts: TOPICS[topic].attempts,
    backoff: { type: 'exponential' as const, delay: 5_000 },
    removeOnComplete: { age: 86_400 },
    removeOnFail: { age: 7 * 86_400 },
  };
}
