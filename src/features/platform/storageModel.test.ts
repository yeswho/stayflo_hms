import { describe, expect, it } from 'vitest';
import { backblazeRegion, SaveStorageTargetInput } from './storageModel';

const base = { create: true, id: 'main', label: 'Main', endpoint: '', region: '', bucket: 'stayflo-files', accessKeyId: 'key', secretAccessKey: 'secret' };
const issues = (input: Record<string, unknown>) => {
  const parsed = SaveStorageTargetInput.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map(issue => `${issue.path.join('.')}:${issue.message}`);
};

describe('storage target form (ADR-027)', () => {
  it('takes the Backblaze region from the endpoint and uses path-style addressing', () => {
    expect(backblazeRegion('https://s3.eu-central-003.backblazeb2.com/')).toBe('eu-central-003');
    expect(backblazeRegion('https://f003.backblazeb2.com')).toBeNull();
    expect(SaveStorageTargetInput.parse({ ...base, provider: 'backblaze', endpoint: 'https://s3.us-west-004.backblazeb2.com' }))
      .toMatchObject({ region: 'us-west-004', endpoint: 'https://s3.us-west-004.backblazeb2.com', forcePathStyle: true });
    expect(issues({ ...base, provider: 'backblaze', endpoint: 'https://example.com' })).toEqual(['endpoint:backblaze_endpoint']);
  });

  it('drops the endpoint for Amazon S3, which needs a real region and virtual-hosted addressing', () => {
    expect(SaveStorageTargetInput.parse({ ...base, provider: 's3', endpoint: 'https://ignored', region: 'ap-south-1' }))
      .toMatchObject({ endpoint: null, region: 'ap-south-1', forcePathStyle: false });
    expect(issues({ ...base, provider: 's3', region: 'mumbai' })).toEqual(['region:aws_region']);
  });

  it('pins R2 to the auto region and checks the other fields', () => {
    expect(SaveStorageTargetInput.parse({ ...base, provider: 'r2', endpoint: 'https://abc123.r2.cloudflarestorage.com' })).toMatchObject({ region: 'auto' });
    expect(issues({ ...base, provider: 'other', id: 'env', bucket: 'Bad_Bucket' })).toEqual(['id:id_reserved', 'bucket:bucket_format']);
    // Provider rules run once the fields themselves are valid
    expect(issues({ ...base, provider: 'other', endpoint: 'nope', secretAccessKey: ' ' }))
      .toEqual(['endpoint:endpoint_format', 'region:region_required', 'secretAccessKey:secret_required']);
    // Editing: a blank secret keeps the stored one
    expect(SaveStorageTargetInput.parse({ ...base, create: false, provider: 'other', endpoint: 'http://minio:9000', region: 'us-east-1', secretAccessKey: '' })).toMatchObject({ secretAccessKey: null });
  });
});
