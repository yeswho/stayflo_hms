import { afterEach, describe, expect, it } from 'vitest';
import { clientKey, rateLimit, setRateLimitStore } from './rateLimit';

const RULE = { name: 'test', max: 3, windowSeconds: 60 };

function memoryStore() {
  const counts = new Map<string, number>();
  return {
    counts,
    hit: async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key)!;
    },
  };
}

afterEach(() => setRateLimitStore(null));

describe('rate limit (Unit 10.2)', () => {
  it('allows `max` hits a window, then says how long until the window ends', async () => {
    setRateLimitStore(memoryStore());
    const start = Date.UTC(2026, 11, 28, 10, 0, 15); // 15 s into a minute

    for (let i = 0; i < 3; i++) {
      expect(await rateLimit(RULE, 'addr', start)).toEqual({ ok: true });
    }

    expect(await rateLimit(RULE, 'addr', start)).toEqual({ ok: false, retryAfter: 45 });
    // Another address has its own count
    expect(await rateLimit(RULE, 'other', start)).toEqual({ ok: true });
    // The next window starts afresh
    expect(await rateLimit(RULE, 'addr', start + 45_000)).toEqual({ ok: true });
  });

  it('keys by rule, caller and window, and keeps each window a second past its end', async () => {
    const seen: [string, number][] = [];
    setRateLimitStore({ hit: async (key, ttl) => {
      seen.push([key, ttl]);
      return 1;
    } });
    await rateLimit(RULE, 'addr', 120_000);

    expect(seen).toEqual([['rl:test:addr:2', 61]]);
  });

  it('allows the request when Redis can\'t be reached', async () => {
    setRateLimitStore({ hit: async () => {
      throw new Error('ECONNREFUSED');
    } });

    expect(await rateLimit(RULE, 'addr')).toEqual({ ok: true });
  });

  it('counts the first forwarded address, hashed', () => {
    const key = clientKey(new Headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }));

    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).not.toContain('203');
    expect(clientKey(new Headers({ 'x-real-ip': '203.0.113.7' }))).toBe(key);
    expect(clientKey(new Headers({ 'x-forwarded-for': '203.0.113.8' }))).not.toBe(key);
  });
});
