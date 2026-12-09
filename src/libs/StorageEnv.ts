import * as z from 'zod';

// S3-compatible object storage (Cloudflare R2 by default; ARCHITECTURE §2): a private bucket for ID scans,
// invoice PDFs, and later imports and exports. Read by the app (uploads, downloads) and the worker (it
// stores invoice PDFs, Unit 4.8), so both Env.ts and WorkerEnv.ts declare it. Optional: without it,
// uploads and PDFs are switched off.

export const storageSchema = {
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('auto'),
  S3_BUCKET: z.string().min(1).optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
};

type StorageConfig = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };

/** The bucket's settings from the environment, or null when any is missing. */
export function loadStorageConfig(source: Record<string, string | undefined> = process.env): StorageConfig | null {
  const env = z.object(storageSchema).parse({
    S3_ENDPOINT: source.S3_ENDPOINT || undefined,
    S3_REGION: source.S3_REGION || undefined,
    S3_BUCKET: source.S3_BUCKET || undefined,
    S3_ACCESS_KEY_ID: source.S3_ACCESS_KEY_ID || undefined,
    S3_SECRET_ACCESS_KEY: source.S3_SECRET_ACCESS_KEY || undefined,
  });
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
    return null;
  }
  return { endpoint: env.S3_ENDPOINT, region: env.S3_REGION, bucket: env.S3_BUCKET, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY };
}
