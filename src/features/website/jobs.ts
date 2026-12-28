import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import { hostingFrom } from './hosting';
import { releaseDomain, runDomainCheck } from './service/domains';

// Hotels' own domains (Unit 10.4, ARCHITECTURE §7.6), both tenant jobs. The hosting provider comes from the
// worker's environment; without one the job throws, so it retries and, if never set up, ends as a dead job.

function hosting() {
  const found = hostingFrom(loadWorkerEnv());
  if (!found) {
    throw new Error('Custom domains need DOMAIN_HOSTING (and for vercel, VERCEL_API_TOKEN and VERCEL_PROJECT_ID) in the worker.');
  }
  return found;
}

/** `website_domain.check`: one check of a pending domain; queues the next while it waits. */
export const websiteDomainCheck: JobHandler<TopicPayload<'website_domain.check'>> = async ({ tx, orgId, payload }) =>
  ({ domainId: payload.domainId, ...await runDomainCheck(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload, hosting()) });

/** `website_domain.release`: takes a removed domain off the hosting project. */
export const websiteDomainRelease: JobHandler<TopicPayload<'website_domain.release'>> = async ({ tx, payload }) =>
  ({ hostname: payload.hostname, ...await releaseDomain(tx, payload.hostname, hosting().hosting) });
