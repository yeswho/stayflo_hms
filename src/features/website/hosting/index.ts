import type { HostingProvider, OwnershipCheck } from './types';
import { hostingEnabled } from '@/libs/HostingEnv';
import { fakeHosting, fakeOwnership } from './fake';
import { dnsOwnership } from './ownership';
import { vercel } from './vercel';

export type { HostingProvider, OwnershipCheck } from './types';

/**
 * The hosting provider and ownership check this installation uses (worker side, Unit 10.4): from
 * DOMAIN_HOSTING, with Vercel's token and project. Null when custom domains are off or Vercel isn't set up.
 */
export function hostingFrom(env: { DOMAIN_HOSTING?: string; NODE_ENV?: string; VERCEL_API_TOKEN?: string; VERCEL_PROJECT_ID?: string; VERCEL_TEAM_ID?: string }): { hosting: HostingProvider; ownership: OwnershipCheck } | null {
  const kind = hostingEnabled(env);
  if (kind === 'fake') {
    return { hosting: fakeHosting, ownership: fakeOwnership };
  }
  if (kind === 'vercel' && env.VERCEL_API_TOKEN && env.VERCEL_PROJECT_ID) {
    return { hosting: vercel({ token: env.VERCEL_API_TOKEN, projectId: env.VERCEL_PROJECT_ID, teamId: env.VERCEL_TEAM_ID }), ownership: dnsOwnership };
  }
  return null;
}
