import * as z from 'zod';

// The fake payment gateway (Unit 10.3) is for development and end-to-end tests only. Read by the app and
// the worker alike (like KeyringEnv), so both Env.ts and WorkerEnv.ts declare it; never set it in production.

export const fakePaymentsSchema = {
  /** `1` lets a property use the `fake` gateway (seeded directly; it has no settings page). */
  PAYMENTS_FAKE: z.enum(['1']).optional(),
};

export function fakePaymentsEnabled(source: Record<string, string | undefined> = process.env): boolean {
  return source.PAYMENTS_FAKE === '1';
}
