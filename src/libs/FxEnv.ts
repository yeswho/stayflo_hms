import * as z from 'zod';

// Nepal Rastra Bank's forex rates (Unit 11.4, ADR-036). Only the worker fetches them, so only WorkerEnv.ts
// declares these.

export const fxSchema = {
  /** NRB's site; its public forex API is under `/api/forex/v1/rates`. */
  NRB_FOREX_URL: z.url().optional(),
  /** `1`: a fake NRB with fixed rates, for development and tests (refused in production). */
  NRB_FAKE: z.enum(['1']).optional(),
};

const NRB_DEFAULT_URL = 'https://www.nrb.org.np';

/** Where the worker reads rates: NRB, or the fake outside production. */
export function nrbTarget(source: { NRB_FOREX_URL?: string; NRB_FAKE?: string; NODE_ENV?: string }): { kind: 'nrb'; baseUrl: string } | { kind: 'fake' } {
  if (source.NRB_FAKE === '1' && source.NODE_ENV !== 'production') {
    return { kind: 'fake' };
  }
  return { kind: 'nrb', baseUrl: (source.NRB_FOREX_URL ?? NRB_DEFAULT_URL).replace(/\/+$/, '') };
}
