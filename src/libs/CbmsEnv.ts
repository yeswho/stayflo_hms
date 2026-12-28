import * as z from 'zod';

// IRD's CBMS (Unit 11.1, ADR-034). Only the worker talks to CBMS, so only WorkerEnv.ts declares these.

export const cbmsSchema = {
  /** CBMS's base URL; IRD uses the same one for its test account and live logins. */
  CBMS_URL: z.url().optional(),
  /**
   * `1`: a fake CBMS that answers like IRD without sending anything (development and tests; refused in
   * production). A login whose username is `fake-100`, `fake-104` or `fake-down` gets that answer.
   */
  CBMS_FAKE: z.enum(['1']).optional(),
};

const CBMS_DEFAULT_URL = 'https://cbapi.ird.gov.np';

/** Which CBMS the worker posts to: IRD's, or the fake one outside production. */
export function cbmsTarget(source: { CBMS_URL?: string; CBMS_FAKE?: string; NODE_ENV?: string }): { kind: 'ird'; baseUrl: string } | { kind: 'fake' } {
  if (source.CBMS_FAKE === '1' && source.NODE_ENV !== 'production') {
    return { kind: 'fake' };
  }
  return { kind: 'ird', baseUrl: (source.CBMS_URL ?? CBMS_DEFAULT_URL).replace(/\/+$/, '') };
}
