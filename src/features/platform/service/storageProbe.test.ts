import type { StorageTarget } from '@/server/storage';
import { S3Client } from '@aws-sdk/client-s3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { probeTarget } from './storageProbe';

// The SDK's own calls succeed; only the browser-style requests (fetch) differ per test
vi.spyOn(S3Client.prototype, 'send').mockResolvedValue({} as never);

const target: StorageTarget = {
  id: 'b2-main',
  provider: 'backblaze',
  endpoint: 'https://s3.us-east-005.backblazeb2.com',
  region: 'us-east-005',
  bucket: 'stayflo',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
  forcePathStyle: true,
  active: true,
};

describe('storage connection test', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('fails the CORS step when the bucket refuses a browser on the app\'s origin', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => (init.method === 'OPTIONS'
      ? new Response(null, { status: 403 })
      : new Response(null, { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);

    const result = await probeTarget(target, 'http://localhost:3000');

    expect(result.ok).toBe(false);
    expect(result.steps.map(step => [step.step, step.ok])).toEqual([['put', true], ['head', true], ['presigned_put', true], ['cors', false], ['delete', true]]);
    expect(result.steps[3]!.error).toContain('http://localhost:3000');

    const preflight = fetchMock.mock.calls.find(([, init]) => init.method === 'OPTIONS')!;

    expect(preflight[0]).toMatch(/^https:\/\/s3\.us-east-005\.backblazeb2\.com\/stayflo\/_stayflo\/probe\//);
    expect(preflight[1].headers).toMatchObject({ 'origin': 'http://localhost:3000', 'access-control-request-method': 'PUT' });
  });

  it('passes once the rule allows the origin', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => new Response(null, {
      status: 200,
      headers: init.method === 'OPTIONS' ? { 'access-control-allow-origin': 'http://localhost:3000' } : {},
    })));

    expect((await probeTarget(target, 'http://localhost:3000')).ok).toBe(true);
  });
});
