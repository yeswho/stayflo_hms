import { createHmac } from 'node:crypto';
import { Redis } from 'ioredis';
import { Env } from '@/libs/Env';
import { logger } from '@/libs/Logger';
import 'server-only';

// Rate limits for public pages with no session (Unit 10.2: the website's availability search). A fixed window
// per key in Redis: INCR and EXPIRE in one MULTI, so a window's count never outlives it. Redis is shared with
// the worker (ADR-017), under the `rl:` prefix.
//
// Fails open: when Redis doesn't answer within 500 ms the request is allowed and a warning logged. These limits
// protect read-only searches from scraping, and a Redis outage must not take every hotel's website down with it.
// Anything that writes or checks a secret (the guest QR's last-name check) keeps its limit in Postgres instead.

export type RateLimitRule = { name: string; max: number; windowSeconds: number };
export type RateLimitResult = { ok: true } | { ok: false; retryAfter: number };

/** Counts one hit on `key` and returns the count in the window, which expires after `ttlSeconds`. */
type RateLimitStore = { hit: (key: string, ttlSeconds: number) => Promise<number> };

const TIMEOUT_MS = 500;

const holder = globalThis as unknown as { __stayfloRateLimitRedis?: Redis; __stayfloRateLimitStore?: RateLimitStore };

function redis(): Redis {
  if (!holder.__stayfloRateLimitRedis || holder.__stayfloRateLimitRedis.status === 'end') {
    const client = new Redis(Env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      connectTimeout: TIMEOUT_MS,
      retryStrategy: times => Math.min(times * 1_000, 10_000),
      connectionName: 'stayflo-app-rate-limit',
    });
    client.on('error', () => {}); // surfaced per call, which fails open
    holder.__stayfloRateLimitRedis = client;
  }
  return holder.__stayfloRateLimitRedis;
}

function within<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Redis did not answer within ${TIMEOUT_MS} ms`)), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const redisStore: RateLimitStore = {
  async hit(key, ttlSeconds) {
    const client = redis();
    if (client.status === 'wait') {
      await within(client.connect());
    }
    const result = await within(client.multi().incr(key).expire(key, ttlSeconds, 'NX').exec());
    const [error, count] = result?.[0] ?? [new Error('Empty MULTI reply'), null];
    if (error) {
      throw error;
    }
    return Number(count);
  },
};

/** Tests swap the store for an in-memory one; null restores Redis. */
export function setRateLimitStore(store: RateLimitStore | null) {
  holder.__stayfloRateLimitStore = store ?? undefined;
}

/**
 * Counts a hit for `id` under `rule` and says whether it is within the limit. `now` is for tests. The window
 * is aligned to the clock, so `retryAfter` is the seconds until the current window ends.
 */
export async function rateLimit(rule: RateLimitRule, id: string, now = Date.now()): Promise<RateLimitResult> {
  const store = holder.__stayfloRateLimitStore ?? redisStore;
  const windowMs = rule.windowSeconds * 1_000;
  const window = Math.floor(now / windowMs);
  let count: number;
  try {
    count = await store.hit(`rl:${rule.name}:${id}:${window}`, rule.windowSeconds + 1);
  } catch (error) {
    logger.warn('Rate limit {name} not checked, allowing: {reason}', { name: rule.name, reason: error instanceof Error ? error.message : String(error) });
    return { ok: true };
  }
  if (count <= rule.max) {
    return { ok: true };
  }
  return { ok: false, retryAfter: Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1_000)) };
}

/**
 * The caller's address as an HMAC: counted without being stored. Behind Vercel or another proxy, the first
 * `x-forwarded-for` entry is the client (the proxy sets it); without one every caller shares 'unknown'.
 */
export function clientKey(headers: Headers): string {
  const address = headers.get('x-forwarded-for')?.split(',')[0]?.trim() || headers.get('x-real-ip') || 'unknown';
  const key = createHmac('sha256', Env.CLERK_SECRET_KEY).update('stayflo.rate-limit.v1').digest();
  return createHmac('sha256', key).update(address).digest('hex').slice(0, 32);
}
