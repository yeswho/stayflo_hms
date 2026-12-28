import * as z from 'zod';

// Where hotels' own domains are connected (Unit 10.4, ADR-033). Read by the app (whether the editor offers
// custom domains) and the worker (which calls the hosting provider), so both Env.ts and WorkerEnv.ts declare it.

export const hostingSchema = {
  /**
   * `vercel`: the Vercel project's domains API (the worker needs VERCEL_API_TOKEN and VERCEL_PROJECT_ID).
   * `fake`: development and tests, no network, never in production. Unset: custom domains are off.
   */
  DOMAIN_HOSTING: z.enum(['vercel', 'fake']).optional(),
};

/** Whether hotels may connect their own domains here: a hosting provider is set, and `fake` only outside production. */
export function hostingEnabled(source: Record<string, string | undefined> = process.env): 'vercel' | 'fake' | null {
  const value = source.DOMAIN_HOSTING;
  if (value === 'vercel') {
    return 'vercel';
  }
  return value === 'fake' && source.NODE_ENV !== 'production' ? 'fake' : null;
}
