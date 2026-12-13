import type { QueueCounts, QueueView, RedisHealth } from '../model';
import type { QueueName } from '@/server/topics';
import { Job, Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Env } from '@/libs/Env';
import { QUEUES } from '@/server/topics';
import 'server-only';

// The app's read-mostly view of BullMQ for the platform queue dashboard. Jobs are still queued only through
// the outbox (ADR-017): this module never adds a job. It reads counts and schedulers, and revives a failed job
// in place (same jobId), which the relay can't do because BullMQ ignores an add for an id it still holds.

const TIMEOUT_MS = 2_500;

type RedisScheduler = { id: string; queue: QueueName; pattern: string | null; tz: string | null; next: number | null };
type BrokerSnapshot = { redis: RedisHealth; queues: QueueView[]; schedulers: RedisScheduler[] | null };
type ReviveState = 'revived' | 'promoted' | 'queued' | 'completed' | 'missing';

export type QueueBroker = {
  snapshot: () => Promise<BrokerSnapshot>;
  ping: () => Promise<boolean>;
  revive: (queue: QueueName, jobId: string) => Promise<ReviveState>;
};

/** host:port/db of a Redis URL, without credentials. */
export function redisEndpoint(url: string): string {
  try {
    const parsed = new URL(url);
    const db = parsed.pathname.replace('/', '') || '0';
    return `${parsed.hostname}:${parsed.port || '6379'}/${db}`;
  } catch {
    return 'invalid REDIS_URL';
  }
}

/** The fields of `INFO` the dashboard shows. */
export function parseRedisInfo(info: string) {
  const fields = new Map<string, string>();
  for (const line of info.split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0 && !line.startsWith('#')) {
      fields.set(line.slice(0, at), line.slice(at + 1).trim());
    }
  }
  const number = (key: string) => (fields.has(key) ? Number(fields.get(key)) : null);
  const maxMemory = fields.get('maxmemory_human');
  return {
    version: fields.get('redis_version') ?? fields.get('valkey_version') ?? null,
    uptimeSeconds: number('uptime_in_seconds'),
    usedMemory: fields.get('used_memory_human') ?? null,
    maxMemory: maxMemory && maxMemory !== '0B' ? maxMemory : null,
    clients: number('connected_clients'),
    evictionPolicy: fields.get('maxmemory_policy') ?? null,
  };
}

function within<T>(promise: Promise<T>, ms = TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Redis did not answer within ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

// One connection per server process, kept across dev reloads. Fail fast: no offline queue, one retry per command.
type Held = { redis: Redis; queues: Map<QueueName, Queue> };
const holder = globalThis as unknown as { __stayfloQueueBroker?: Held };

function held(): Held {
  if (!holder.__stayfloQueueBroker || holder.__stayfloQueueBroker.redis.status === 'end') {
    const redis = new Redis(Env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: TIMEOUT_MS,
      retryStrategy: times => Math.min(times * 1_000, 10_000),
      connectionName: 'stayflo-app-queue-dashboard',
    });
    redis.on('error', () => {}); // surfaced per request as RedisHealth.error
    holder.__stayfloQueueBroker = { redis, queues: new Map() };
  }
  return holder.__stayfloQueueBroker;
}

async function connected(): Promise<Redis> {
  const { redis } = held();
  if (redis.status === 'wait') {
    await within(redis.connect());
  } else if (redis.status !== 'ready') {
    let settle = () => {};
    await within(new Promise<void>((resolve, reject) => {
      const ready = () => {
        settle();
        resolve();
      };
      const failed = (error: Error) => {
        settle();
        reject(error);
      };
      settle = () => {
        redis.off('ready', ready);
        redis.off('error', failed);
      };
      redis.on('ready', ready);
      redis.on('error', failed);
    })).finally(() => settle());
  }
  return redis;
}

function queue(name: QueueName): Queue {
  const state = held();
  let found = state.queues.get(name);
  if (!found) {
    found = new Queue(name, { connection: state.redis });
    found.on('error', () => {});
    state.queues.set(name, found);
  }
  return found;
}

async function queueView(name: QueueName): Promise<QueueView> {
  const q = queue(name);
  const [counts, paused, workers] = await Promise.all([
    q.getJobCounts('waiting', 'active', 'delayed', 'prioritized', 'failed', 'completed'),
    q.isPaused(),
    q.getWorkersCount().catch(() => null), // CLIENT LIST can be disabled on managed Redis
  ]);
  return { name, paused, workers, counts: counts as QueueCounts };
}

async function schedulers(): Promise<RedisScheduler[]> {
  const lists = await Promise.all(QUEUES.map(async name => (await queue(name).getJobSchedulers(0, -1, true)).map(scheduler => ({
    id: scheduler.key,
    queue: name,
    pattern: scheduler.pattern ?? null,
    tz: scheduler.tz ?? null,
    next: scheduler.next ?? null,
  }))));
  return lists.flat();
}

export const bullBroker: QueueBroker = {
  async ping() {
    try {
      const redis = await connected();
      return (await within(redis.ping())) === 'PONG';
    } catch {
      return false;
    }
  },

  async snapshot() {
    const endpoint = redisEndpoint(Env.REDIS_URL);
    try {
      const redis = await connected();
      const started = performance.now();
      await within(redis.ping());
      const latencyMs = Math.round((performance.now() - started) * 10) / 10;
      const [info, queues, found] = await within(Promise.all([
        redis.info().catch(() => ''),
        Promise.all(QUEUES.map(queueView)),
        schedulers().catch(() => null),
      ]), TIMEOUT_MS * 2);
      return { redis: { ok: true, endpoint, latencyMs, ...parseRedisInfo(info) }, queues, schedulers: found };
    } catch (error) {
      return { redis: { ok: false, endpoint, error: message(error) }, queues: [], schedulers: null };
    }
  },

  async revive(name, jobId) {
    await connected();
    const job = await within(Job.fromId(queue(name), jobId));
    if (!job) {
      return 'missing';
    }
    const state = await within(job.getState());
    if (state === 'failed') {
      // A fresh attempt budget, matching job_run.attempts reset to 0
      await within(job.retry('failed', { resetAttemptsMade: true, resetAttemptsStarted: true }));
      return 'revived';
    }
    if (state === 'delayed') {
      await within(job.promote());
      return 'promoted';
    }
    return state === 'completed' ? 'completed' : 'queued';
  },
};
