import { describe, expect, it, vi } from 'vitest';
import { parseRedisInfo, redisEndpoint } from './broker';

vi.mock('@/libs/Env', () => ({ Env: { REDIS_URL: 'redis://127.0.0.1:6379' } }));

describe('queue broker helpers', () => {
  it('shows a Redis URL without its credentials', () => {
    expect(redisEndpoint('redis://default:s3cret@cache.internal:6380/2')).toBe('cache.internal:6380/2');
    expect(redisEndpoint('rediss://user:pw@redis.example')).toBe('redis.example:6379/0');
    expect(redisEndpoint('not a url')).toBe('invalid REDIS_URL');
  });

  it('reads the INFO fields the dashboard shows', () => {
    const info = [
      '# Server',
      'redis_version:7.4.1',
      'uptime_in_seconds:86410',
      '# Clients',
      'connected_clients:6',
      '# Memory',
      'used_memory_human:2.31M',
      'maxmemory_human:0B',
      'maxmemory_policy:noeviction',
    ].join('\r\n');

    expect(parseRedisInfo(info)).toEqual({ version: '7.4.1', uptimeSeconds: 86_410, usedMemory: '2.31M', maxMemory: null, clients: 6, evictionPolicy: 'noeviction' });
    expect(parseRedisInfo('')).toEqual({ version: null, uptimeSeconds: null, usedMemory: null, maxMemory: null, clients: null, evictionPolicy: null });
  });
});
