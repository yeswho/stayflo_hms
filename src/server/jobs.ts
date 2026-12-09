import type { DbExecutor } from './tx';

// Job handler contract (ARCHITECTURE §8). Feature jobs.ts files implement it; src/workers runs them.

type JobContext<P = unknown> = {
  /** Tenant jobs: `withTenant` for the job's org (RLS applies). Platform jobs: a system transaction. */
  tx: DbExecutor;
  orgId: string | null;
  payload: P;
  jobId: string;
  attempt: number;
};

/** Returns a JSON-serializable result, stored on job_run. Effects must go through `tx`. */
export type JobHandler<P = unknown> = (ctx: JobContext<P>) => Promise<unknown>;
