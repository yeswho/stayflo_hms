import * as z from 'zod';

// Storage settings (/admin/settings/storage, ADR-027): provider presets and the form schema, shared by the
// sheet (live hints) and the server (validation). Pure: no server imports.

export const STORAGE_PROVIDERS = ['backblaze', 's3', 'r2', 'other'] as const;
export type StorageProviderName = (typeof STORAGE_PROVIDERS)[number];

/** `^[a-z0-9][a-z0-9-]{1,30}$`, never `env` (the S3_* bucket). Fixed once saved: stored references name it. */
export const TARGET_ID = /^[a-z0-9][a-z0-9-]{1,30}$/;
/** S3 bucket naming: 3–63 lowercase letters, digits, dots and hyphens, starting and ending with a letter or digit. */
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const BACKBLAZE_ENDPOINT = /^https:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com$/;
const R2_ENDPOINT = /^https:\/\/[a-z0-9]+\.r2\.cloudflarestorage\.com$/;
const AWS_REGION = /^[a-z]{2}(?:-[a-z]+)+-\d$/;

/** What each provider needs: whether an endpoint is typed, the fixed region if any, and the path style. */
export const STORAGE_PRESETS: Record<StorageProviderName, { endpoint: 'required' | 'none'; region: 'from_endpoint' | 'auto' | 'typed'; forcePathStyle: boolean }> = {
  backblaze: { endpoint: 'required', region: 'from_endpoint', forcePathStyle: true },
  s3: { endpoint: 'none', region: 'typed', forcePathStyle: false },
  r2: { endpoint: 'required', region: 'auto', forcePathStyle: true },
  other: { endpoint: 'required', region: 'typed', forcePathStyle: true },
};

/** The Backblaze region in an endpoint like `https://s3.us-west-004.backblazeb2.com`, or null. */
export function backblazeRegion(endpoint: string): string | null {
  return BACKBLAZE_ENDPOINT.exec(endpoint.trim().replace(/\/$/, ''))?.[1] ?? null;
}

const text = (max: number) => z.string().trim().max(max);

export const SaveStorageTargetInput = z
  .object({
    /** true: a new target (the id must be free); false: edit the target with this id. */
    create: z.boolean(),
    id: z.string().trim().regex(TARGET_ID, 'id_format').refine(id => id !== 'env', 'id_reserved'),
    label: text(80).min(1),
    provider: z.enum(STORAGE_PROVIDERS),
    endpoint: text(200),
    region: text(40),
    bucket: text(63).regex(BUCKET, 'bucket_format'),
    accessKeyId: text(200).min(1),
    /** Write-only. Empty on edit keeps the stored one; required on create. */
    secretAccessKey: z.string().max(500),
  })
  .transform((input, ctx) => {
    const preset = STORAGE_PRESETS[input.provider];
    const endpoint = preset.endpoint === 'none' ? null : input.endpoint.replace(/\/$/, '');
    let region = input.region;
    if (input.provider === 'backblaze') {
      region = (endpoint && backblazeRegion(endpoint)) ?? '';
      if (!region) {
        ctx.addIssue({ code: 'custom', path: ['endpoint'], message: 'backblaze_endpoint' });
      }
    } else if (input.provider === 'r2') {
      region = 'auto';
      if (!endpoint || !R2_ENDPOINT.test(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['endpoint'], message: 'r2_endpoint' });
      }
    } else if (input.provider === 's3') {
      if (!AWS_REGION.test(region)) {
        ctx.addIssue({ code: 'custom', path: ['region'], message: 'aws_region' });
      }
    } else {
      if (!endpoint || !/^https?:\/\/[^\s/]+$/.test(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['endpoint'], message: 'endpoint_format' });
      }
      if (!region) {
        ctx.addIssue({ code: 'custom', path: ['region'], message: 'region_required' });
      }
    }
    if (input.create && input.secretAccessKey.trim() === '') {
      ctx.addIssue({ code: 'custom', path: ['secretAccessKey'], message: 'secret_required' });
    }
    return {
      ...input,
      endpoint,
      region,
      secretAccessKey: input.secretAccessKey.trim() || null,
      forcePathStyle: preset.forcePathStyle,
    };
  });
export type SaveStorageTargetData = z.output<typeof SaveStorageTargetInput>;

/** One saved target as the settings page shows it: never the secret. */
export type StorageTargetView = {
  id: string;
  label: string;
  provider: StorageProviderName;
  endpoint: string | null;
  region: string;
  bucket: string;
  accessKeyId: string;
  active: boolean;
  /** Whether the secret decrypts with this server's ENCRYPTION_KEY. */
  secretReadable: boolean;
  lastTest: { at: string; ok: boolean; error: string | null } | null;
  /** Stored files whose reference names this target (ID scans, invoice PDFs, imports, exports). */
  files: number;
  updatedAt: string;
};

export type StorageSettingsView = {
  targets: StorageTargetView[];
  /** The S3_* environment bucket: used when no target is active, and for files stored before targets existed. */
  env: { configured: boolean; endpoint: string | null; bucket: string | null; files: number };
  /** Whether ENCRYPTION_KEY is set (secrets can be saved). */
  keyring: boolean;
  /** The app's origin, offered as the CORS origin. */
  origin: string;
};

/** What a connection test did, step by step, so a failure says which call the provider refused. */
export type ProbeStep = 'put' | 'head' | 'presigned_put' | 'cors' | 'delete';
export type ProbeResult = { ok: boolean; steps: { step: ProbeStep; ok: boolean; error: string | null }[] };
