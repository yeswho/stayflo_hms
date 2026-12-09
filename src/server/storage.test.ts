import { describe, expect, it, vi } from 'vitest';

vi.mock('@/libs/StorageEnv', () => ({
  loadStorageConfig: () => ({ endpoint: 'https://acct.r2.cloudflarestorage.com', region: 'auto', bucket: 'stayflo', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' }),
}));

const { isOwnKey, keyPrefix, newObjectKey, presignDownload, presignUpload, storageConfigured } = await import('./storage');

const A = { orgId: 'org_a', propertyId: '11111111-1111-4111-8111-111111111111' };
const B = { orgId: 'org_b', propertyId: '22222222-2222-4222-8222-222222222222' };

describe('object storage keys and presigned URLs', () => {
  it('makes keys under the org and property prefix, only for allowed types', () => {
    const key = newObjectKey(A, 'id_scan', 'image/jpeg')!;

    expect(key).toMatch(/^org\/org_a\/property\/11111111-1111-4111-8111-111111111111\/id_scan\/[0-9a-f-]{36}\.jpg$/);
    expect(keyPrefix(A, 'id_scan')).toBe('org/org_a/property/11111111-1111-4111-8111-111111111111/id_scan/');
    expect(newObjectKey(A, 'id_scan', 'text/html')).toBeNull();
    expect(isOwnKey(A, 'id_scan', key)).toBe(true);
    // Another tenant's key, a path escape, or a name the app didn't make
    expect(isOwnKey(B, 'id_scan', key)).toBe(false);
    expect(isOwnKey(A, 'id_scan', `${keyPrefix(A, 'id_scan')}../../org_b/x.jpg`)).toBe(false);
    expect(isOwnKey(A, 'id_scan', `${keyPrefix(A, 'id_scan')}passport.jpg`)).toBe(false);
  });

  it('signs an upload with its type and size, and refuses anything out of bounds', async () => {
    expect(storageConfigured()).toBe(true);

    const key = newObjectKey(A, 'id_scan', 'application/pdf')!;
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
});
