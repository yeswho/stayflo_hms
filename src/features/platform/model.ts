import type { Tone } from '@/components/statusTones';
import type { ActionResult } from '@/server/action';

// Queue dashboard (/admin/queues) view models: plain JSON from the server to the client component.

export const JOB_STATUSES = ['running', 'succeeded', 'failed', 'dead'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const OUTBOX_STATES = ['due', 'waiting', 'failing'] as const;
/** due: ready for the relay now · waiting: delayed or backing off · failing: the relay couldn't hand it to Redis. */
export type OutboxState = (typeof OUTBOX_STATES)[number];

export const JOB_TONE: Record<JobStatus, Tone> = { running: 'info', succeeded: 'ok', failed: 'warn', dead: 'danger' };
export const OUTBOX_TONE: Record<OutboxState, Tone> = { due: 'info', waiting: 'neutral', failing: 'danger' };

/** A running job_run row not touched for this long has lost its worker (crash, deploy, OOM). */
export const STUCK_AFTER_MINUTES = 15;
/** The relay is behind when the oldest due outbox row has waited longer than this. */
export const LAG_WARN_SECONDS = 30;
/** Inspector page size. */
export const PAGE_SIZE = 50;

export type RedisHealth
  = | {
    ok: true;
    /** host:port/db, never the password. */
    endpoint: string;
    latencyMs: number;
    version: string | null;
    uptimeSeconds: number | null;
    usedMemory: string | null;
    maxMemory: string | null;
    clients: number | null;
    /** BullMQ needs `noeviction`: any other policy can silently drop queued jobs. */
    evictionPolicy: string | null;
  }
  | { ok: false; endpoint: string; error: string };

export type QueueCounts = { waiting: number; active: number; delayed: number; prioritized: number; failed: number; completed: number };

export type QueueView = {
  name: string;
  paused: boolean;
  /** Worker connections listening on this queue; null when Redis refuses CLIENT LIST (some managed providers). */
  workers: number | null;
  counts: QueueCounts;
};

export type SchedulerView = {
  id: string;
  queue: string;
  topic: string;
  pattern: string;
  tz: string;
  /** Registered in Redis (the worker upserted it). False: the worker never started, or registration failed. */
  registered: boolean | null;
  nextRunAt: string | null;
  lastRun: { key: string; status: JobStatus; at: string; error: string | null } | null;
};

export type OutboxLag = {
  pending: number;
  due: number;
  waiting: number;
  failing: number;
  /** Seconds the oldest due row has waited for the relay; null when nothing is due. */
  oldestDueSeconds: number | null;
  nextAvailableAt: string | null;
  dispatchedLastHour: number;
  /** 95th percentile of dispatched_at − available_at over the last hour. */
  p95LagSeconds: number | null;
  lastRelayError: string | null;
};

export type JobTotals = Record<JobStatus, number> & { stuck: number };

export type TopicView = {
  topic: string;
  queue: string;
  attempts: number;
  /** Platform topics run with no org (schedulers and their fan-out); tenant topics run as one org. */
  last24h: { succeeded: number; failed: number; dead: number; running: number };
  lastFinishedAt: string | null;
};

export type QueueOverview = {
  generatedAt: string;
  redis: RedisHealth;
  queues: QueueView[];
  schedulers: SchedulerView[];
  outbox: OutboxLag;
  jobs: JobTotals;
  topics: TopicView[];
};

export type JobRunView = {
  key: string;
  topic: string;
  queue: string | null;
  orgId: string | null;
  orgName: string | null;
  status: JobStatus;
  /** Stuck: running, but no update for STUCK_AFTER_MINUTES. */
  stuck: boolean;
  attempts: number;
  maxAttempts: number | null;
  payload: unknown;
  result: unknown;
  lastError: string | null;
  /** True when the outbox still holds the row, so a retry can re-arm it (relayed jobs; not scheduler runs). */
  relayed: boolean;
  createdAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type OutboxView = {
  id: string;
  topic: string;
  queue: string | null;
  orgId: string | null;
  orgName: string | null;
  state: OutboxState;
  payload: unknown;
  dedupeKey: string | null;
  attempts: number;
  lastError: string | null;
  availableAt: string;
  createdAt: string;
};

export type InspectorFilters = {
  tab: 'jobs' | 'outbox';
  /** A job_run status, or `stuck` (running without an update for STUCK_AFTER_MINUTES). */
  status?: JobStatus | 'stuck';
  state?: OutboxState;
  topic?: string;
  org?: string;
  q?: string;
  /** Keyset cursor: the `updatedAt` (jobs) or `availableAt` (outbox) of the last row shown, with its key. */
  after?: string;
};

export type Inspector
  = | { tab: 'jobs'; rows: JobRunView[]; next: string | null }
    | { tab: 'outbox'; rows: OutboxView[]; next: string | null };

export type RetryOutcome = {
  key: string;
  /**
   * revived: Redis moved the failed job back to waiting · promoted: a delayed retry runs now · relay: the outbox
   * row is re-armed and the relay sends it · queued: already waiting or running · gone: neither Redis nor the
   * outbox has it (an old scheduler run: run the scheduler instead) · skipped: not failed or dead any more.
   */
  outcome: 'revived' | 'promoted' | 'relay' | 'queued' | 'gone' | 'skipped';
};

/** The dashboard's server actions, as the client component receives them. */
export type QueueActions = {
  retry: (call: { input: { keys: string[] } }) => Promise<ActionResult<RetryOutcome[]>>;
  runScheduler: (call: { input: { id: string } }) => Promise<ActionResult<{ queued: boolean; topic: string }>>;
  dispatch: (call: { input: { ids: string[] } }) => Promise<ActionResult<{ released: number }>>;
};
