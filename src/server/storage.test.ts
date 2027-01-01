import type { StorageTarget } from './storage';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/libs/StorageEnv', () => ({
  loadStorageConfig: () => ({ endpoint: 'https://acct.r2.cloudflarestorage.com', region: 'auto', bucket: 'stayflo', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' }),
}));

const { invalidateStorageTargets, isOwnKey, keyPrefix, newObjectKey, objectRef, parseRef, presignDownload, presignUpload, setStorageTargetSource, storageConfigured } = await import('./storage');

const A = { orgId: 'org_a', propertyId: '11111111-1111-4111-8111-111111111111' };
const B = { orgId: 'org_b', propertyId: '22222222-2222-4222-8222-222222222222' };

const b2 = (overrides: Partial<StorageTarget> = {}): StorageTarget => ({
  id: 'b2-main',
  provider: 'backblaze',
  endpoint: 'https://s3.us-west-004.backblazeb2.com',
  region: 'us-west-004',
  bucket: 'stayflo-files',
  accessKeyId: '004keyid',
  secretAccessKey: 'b2-secret',
  forcePathStyle: true,
  active: true,
  ...overrides,
});

afterEach(() => {
  setStorageTargetSource(null);
});

describe('object storage keys and presigned URLs', () => {
  it('makes keys under the org and property prefix, only for allowed types', async () => {
    const key = (await newObjectKey(A, 'id_scan', 'image/jpeg'))!;

    expect(key).toMatch(/^org\/org_a\/property\/11111111-1111-4111-8111-111111111111\/id_scan\/[0-9a-f-]{36}\.jpg$/);
    expect(keyPrefix(A, 'id_scan')).toBe('org/org_a/property/11111111-1111-4111-8111-111111111111/id_scan/');
    expect(await newObjectKey(A, 'id_scan', 'text/html')).toBeNull();
    expect(isOwnKey(A, 'id_scan', key)).toBe(true);
    // Another tenant's key, a path escape, or a name the app didn't make
    expect(isOwnKey(B, 'id_scan', key)).toBe(false);
    expect(isOwnKey(A, 'id_scan', `${keyPrefix(A, 'id_scan')}../../org_b/x.jpg`)).toBe(false);
    expect(isOwnKey(A, 'id_scan', `${keyPrefix(A, 'id_scan')}passport.jpg`)).toBe(false);
  });

  it('signs an upload with its type and size, and refuses anything out of bounds', async () => {
    expect(await storageConfigured()).toBe(true);

    const key = (await newObjectKey(A, 'id_scan', 'application/pdf'))!;
    const url = new URL(await presignUpload(A, 'id_scan', key, 'application/pdf', 2048));

    expect(url.host).toBe('acct.r2.cloudflarestorage.com');
    expect(url.pathname).toBe(`/stayflo/${key}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');

    await expect(presignUpload(B, 'id_scan', key, 'application/pdf', 2048)).rejects.toThrow();
    await expect(presignUpload(A, 'id_scan', key, 'application/pdf', 11 * 1024 * 1024)).rejects.toThrow();
    expect(new URL(await presignDownload(A, 'id_scan', key)).searchParams.get('X-Amz-Expires')).toBe('60');
    await expect(presignDownload(B, 'id_scan', key)).rejects.toThrow();
  });

  it('takes receipts as photos (HEIC from a phone included) or PDFs up to 10 MB (Unit 15.2)', async () => {
    const key = (await newObjectKey(A, 'receipt', 'image/heic'))!;

    expect(key).toMatch(/\/receipt\/[0-9a-f-]{36}\.heic$/);
    expect(await newObjectKey(A, 'receipt', 'image/svg+xml')).toBeNull();
    expect(await newObjectKey(A, 'receipt', 'text/html')).toBeNull();
    expect(isOwnKey(A, 'receipt', key)).toBe(true);
    expect(isOwnKey(A, 'id_scan', key)).toBe(false);
    expect(new URL(await presignUpload(A, 'receipt', key, 'image/heic', 10 * 1024 * 1024)).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');

    await expect(presignUpload(A, 'receipt', key, 'image/heic', 10 * 1024 * 1024 + 1)).rejects.toThrow();
  });
});

describe('storage targets (ADR-027)', () => {
  it('reads a bare key as the env bucket, and a prefixed one as its target', () => {
    expect(parseRef('org/org_a/x.jpg')).toEqual({ targetId: 'env', key: 'org/org_a/x.jpg' });
    expect(parseRef('b2-main:org/org_a/x.jpg')).toEqual({ targetId: 'b2-main', key: 'org/org_a/x.jpg' });
    // Not a target id: the whole string is the key (and isOwnKey rejects it)
    expect(parseRef('B2:org/x').targetId).toBe('env');
  });

  it('writes new files to the active target, and keeps old ones on the bucket they were stored in', async () => {
    const legacy = (await newObjectKey(A, 'id_scan', 'image/jpeg'))!;
    setStorageTargetSource(async () => [b2()]);

    const ref = (await newObjectKey(A, 'id_scan', 'image/jpeg'))!;

    expect(ref).toMatch(/^b2-main:org\/org_a\//);
    expect(isOwnKey(A, 'id_scan', ref)).toBe(true);
    expect(isOwnKey(B, 'id_scan', ref)).toBe(false);

    const upload = new URL(await presignUpload(A, 'id_scan', ref, 'image/jpeg', 1000));

    expect(upload.host).toBe('s3.us-west-004.backblazeb2.com');
    expect(upload.pathname).toBe(`/stayflo-files/${parseRef(ref).key}`);
    // No default CRC32 checksum: Backblaze rejects x-amz-checksum-* headers
    expect([...upload.searchParams.keys()].some(name => name.toLowerCase().includes('checksum'))).toBe(false);
    expect(upload.searchParams.get('X-Amz-SignedHeaders')).not.toContain('checksum');

    // A file stored before the switch still downloads from the env bucket
    expect(new URL(await presignDownload(A, 'id_scan', legacy)).host).toBe('acct.r2.cloudflarestorage.com');
  });

  it('falls back to env without an active target, and refuses a target that is gone or can\'t be decrypted', async () => {
    setStorageTargetSource(async () => [b2({ active: false })]);

    expect(await objectRef('org/org_a/property/x/invoice_pdf/y.pdf')).toBe('org/org_a/property/x/invoice_pdf/y.pdf');

    const key = `${keyPrefix(A, 'id_scan')}00000000-0000-4000-8000-000000000001.jpg`;

    expect(new URL(await presignDownload(A, 'id_scan', `b2-main:${key}`)).host).toBe('s3.us-west-004.backblazeb2.com');
    await expect(presignDownload(A, 'id_scan', `old-bucket:${key}`)).rejects.toThrow(/old-bucket is not configured/);

    setStorageTargetSource(async () => [b2({ secretAccessKey: null })]);

    await expect(presignDownload(A, 'id_scan', `b2-main:${key}`)).rejects.toThrow(/could not be decrypted/);
  });

  it('uses AWS S3 by region when a target has no endpoint, and sees admin changes after invalidation', async () => {
    let targets = [b2({ id: 'aws', provider: 's3', endpoint: null, region: 'ap-south-1', bucket: 'stayflo-aws', forcePathStyle: false })];
    setStorageTargetSource(async () => targets);
    const ref = (await newObjectKey(A, 'id_scan', 'image/png'))!;

    expect(new URL(await presignUpload(A, 'id_scan', ref, 'image/png', 10)).host).toBe('stayflo-aws.s3.ap-south-1.amazonaws.com');

    targets = [];
    await invalidateStorageTargets();

    expect(await newObjectKey(A, 'id_scan', 'image/png')).toMatch(/^org\//);
  });
});
