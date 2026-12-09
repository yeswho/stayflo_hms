import { describe, expect, it } from 'vitest';
import { loadStorageConfig } from './StorageEnv';

describe('loadStorageConfig (Unit 4.8)', () => {
  const full = { S3_ENDPOINT: 'https://acct.r2.cloudflarestorage.com', S3_BUCKET: 'stayflo', S3_ACCESS_KEY_ID: 'AKIDEXAMPLE', S3_SECRET_ACCESS_KEY: 'secret-example' };

  it('reads the bucket, with the region defaulting to auto', () => {
    expect(loadStorageConfig(full)).toEqual({ endpoint: full.S3_ENDPOINT, region: 'auto', bucket: 'stayflo', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example' });
  });

  it('is off when anything is missing or empty, and refuses a malformed endpoint', () => {
    expect(loadStorageConfig({})).toBeNull();
    expect(loadStorageConfig({ ...full, S3_SECRET_ACCESS_KEY: '' })).toBeNull();
    expect(() => loadStorageConfig({ ...full, S3_ENDPOINT: 'not a url' })).toThrow();
  });
});
