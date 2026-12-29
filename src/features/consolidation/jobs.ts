import type { NrbFeed } from './nrb';
import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { nrbTarget } from '@/libs/FxEnv';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import { emit } from '@/server/outbox';
import { addDays, dateInTimeZone } from '@/utils/BusinessDate';
import { fakeNrb, nrbFeed } from './nrb';
import { nrbGroups, storeNrbRates } from './service/rates';
import 'server-only';

// Background jobs of group consolidation (Unit 11.4; registered in src/workers/registry.ts). Storing is an
// upsert per day and pair, so a repeated fetch changes nothing.

/** NRB publishes on Kathmandu days; the nightly fetch looks back this far for late or weekend rates. */
const LOOKBACK_DAYS = 3;

function feed(): NrbFeed {
  const target = nrbTarget(loadWorkerEnv());
  return target.kind === 'fake' ? fakeNrb : nrbFeed(target.baseUrl);
}

/** `fx.nrb_fetch` (tenant): NRB's rates for the span, stored for the currencies the group uses. */
export function fxNrbFetchWith(source: () => NrbFeed): JobHandler<TopicPayload<'fx.nrb_fetch'>> {
  return async ({ tx, orgId, payload }) => storeNrbRates(tx, orgId!, payload, source());
}

export const fxNrbFetch = fxNrbFetchWith(feed);

/** `fx.nrb_all` (platform, daily): one fetch of the last few days per group with the feed on. */
export const fxNrbAll: JobHandler<TopicPayload<'fx.nrb_all'>> = async ({ tx }) => {
  const today = dateInTimeZone(new Date(), 'Asia/Kathmandu');
  const groups = await nrbGroups(tx);
  for (const orgId of groups) {
    await emit(tx, 'fx.nrb_fetch', { from: addDays(today, -LOOKBACK_DAYS), to: today }, { orgId, dedupeKey: `nrb:${today}` });
  }
  return { groups: groups.length };
};
