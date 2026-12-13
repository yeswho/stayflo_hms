import type { ProbeResult, ProbeStep } from '../storageModel';
import type { StorageTarget } from '@/server/storage';
import { DeleteObjectCommand, HeadObjectCommand, PutBucketCorsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { storageClient } from '@/server/storage';
import 'server-only';

// The network side of storage settings (ADR-027): a connection test and the bucket CORS rule. Separate from
// the database service so tests replace it.

const PROBE_PREFIX = '_stayflo/probe/';

const reason = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 300);

/**
 * Puts, heads and deletes a small object, uploads one through a presigned PUT (the way browsers upload), and
 * sends the CORS preflight a browser on `origin` sends before that PUT. So a provider that rejects the
 * signature or checksum headers, or a bucket without a CORS rule for the app, fails here rather than at the
 * front desk: the server-side PUT alone passes even when every browser upload is blocked.
 */
export async function probeTarget(target: StorageTarget, origin: string): Promise<ProbeResult> {
  const client = storageClient(target);
  const steps: ProbeResult['steps'] = [];
  const key = `${PROBE_PREFIX}${crypto.randomUUID()}.txt`;
  const presignedKey = `${PROBE_PREFIX}${crypto.randomUUID()}.txt`;
  const body = new TextEncoder().encode('StayFlo storage check\n');

  const run = async (step: ProbeStep, fn: () => Promise<unknown>) => {
    try {
      await fn();
      steps.push({ step, ok: true, error: null });
      return true;
    } catch (error) {
      steps.push({ step, ok: false, error: reason(error) });
      return false;
    }
  };

  const stored = await run('put', () => client.send(new PutObjectCommand({ Bucket: target.bucket, Key: key, Body: body, ContentType: 'text/plain' })));
  if (stored) {
    await run('head', () => client.send(new HeadObjectCommand({ Bucket: target.bucket, Key: key })));
    await run('presigned_put', async () => {
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket: target.bucket, Key: presignedKey, ContentType: 'text/plain', ContentLength: body.byteLength }), { expiresIn: 60 });
      const response = await fetch(url, { method: 'PUT', headers: { 'content-type': 'text/plain' }, body });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
      }
    });
    await run('cors', async () => {
      const url = await getSignedUrl(client, new PutObjectCommand({ Bucket: target.bucket, Key: presignedKey, ContentType: 'image/jpeg', ContentLength: 1 }), { expiresIn: 60 });
      const response = await fetch(url, {
        method: 'OPTIONS',
        headers: { 'origin': origin, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'content-type' },
      });
      const allowed = response.headers.get('access-control-allow-origin');
      if (!response.ok || (allowed !== '*' && allowed !== origin)) {
        throw new Error(`No CORS rule lets ${origin} upload (preflight HTTP ${response.status}). Apply CORS for this target.`);
      }
    });
    await run('delete', async () => {
      await client.send(new DeleteObjectCommand({ Bucket: target.bucket, Key: key }));
      await client.send(new DeleteObjectCommand({ Bucket: target.bucket, Key: presignedKey }));
    });
  }
  return { ok: steps.every(step => step.ok), steps };
}

/** Lets browsers on `origins` PUT uploads and GET downloads with presigned URLs (S3 PutBucketCors). */
export async function putBucketCors(target: StorageTarget, origins: string[]): Promise<void> {
  await storageClient(target).send(new PutBucketCorsCommand({
    Bucket: target.bucket,
    CORSConfiguration: {
      CORSRules: [{
        AllowedOrigins: origins,
        AllowedMethods: ['GET', 'HEAD', 'PUT'],
        AllowedHeaders: ['*'],
        ExposeHeaders: ['ETag'],
        MaxAgeSeconds: 3600,
      }],
    },
  }));
}
