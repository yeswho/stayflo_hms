import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadStorageConfig } from '@/libs/StorageEnv';
import { currentTransaction } from './openTransaction';
import { loadStorageTargets } from './storageTargets';
import 'server-only';

// Object storage (ARCHITECTURE §2, ADR-027): private S3-compatible buckets (AWS S3, Backblaze B2, Cloudflare R2).
// The browser uploads and downloads directly with short-lived presigned URLs, so files never pass through
// the app. Every object key starts with `org/{orgId}/`, and a tenant can only sign keys under its own prefix.
//
// Buckets are "storage targets": the ones a superadmin set up in /admin (table storage_target, loaded through
// the source each runtime registers), plus `env`, the bucket in the S3_* variables. New files go to the
// active target, or to `env` when none is active. A stored reference names its target, `<targetId>:<key>`,
// so files stay readable after the active target changes; a bare key (every file stored before targets
// existed, and new files on `env`) belongs to `env`.

/** What may be uploaded, by kind: the content types allowed and the size limit. */
export const UPLOAD_KINDS = {
  id_scan: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }, maxBytes: 10 * 1024 * 1024 },
  /** Written by the worker (Unit 4.8), named after the invoice id; never uploaded by a browser. */
  invoice_pdf: { types: { 'application/pdf': 'pdf' }, maxBytes: 5 * 1024 * 1024 },
  /** Report exports (Unit 4.11), written by the worker, named after the export id. */
  report_export: { types: { 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' }, maxBytes: 20 * 1024 * 1024 },
  /** Data migration files (FR-15.1, Unit 6.1): uploaded by the browser, read by the import worker. */
  import_file: { types: { 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' }, maxBytes: 20 * 1024 * 1024 },
  /** A photo or PDF of a receipt or a vendor's bill (Unit 15.2), taken on a phone at the desk. HEIC is what iPhones take. */
  receipt: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' }, maxBytes: 10 * 1024 * 1024 },
  /** The group's logo (Unit 7.4): printed on invoices and registration cards and shown in the app header. No SVG: it could carry script. */
  org_logo: { types: { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }, maxBytes: 1024 * 1024 },
  /** A photograph for the property's website as the browser sent it (Unit 10.1); deleted once resized. No SVG. */
  website_upload: { types: { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }, maxBytes: 15 * 1024 * 1024 },
  /** The resized copies the website shows, written by the server (WebP, metadata stripped). */
  website_image: { types: { 'image/webp': 'webp' }, maxBytes: 3 * 1024 * 1024 },
} as const;
export type UploadKind = keyof typeof UPLOAD_KINDS;

/** How long a presigned URL works. Long enough to upload a phone photo on a slow line, short enough not to leak. */
const UPLOAD_TTL_SECONDS = 5 * 60;
const DOWNLOAD_TTL_SECONDS = 60;
/** How long loaded targets are reused before asking the source again. */
const TARGETS_TTL_MS = 30_000;

const ENV_TARGET_ID = 'env';
const TARGET_ID = /^[a-z0-9][a-z0-9-]{1,30}$/;

export type StorageProvider = 's3' | 'backblaze' | 'r2' | 'other';

/** One bucket and how to reach it. `secretAccessKey` is null when it couldn't be decrypted (no or wrong key). */
export type StorageTarget = {
  id: string;
  provider: StorageProvider;
  /** null for AWS S3: the SDK derives the endpoint from the region. */
  endpoint: string | null;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string | null;
  forcePathStyle: boolean;
  active: boolean;
};

/** A property's files, or (propertyId null) the group's own, such as a guest import. */
type Scope = { orgId: string; propertyId: string | null };

type TargetSource = () => Promise<StorageTarget[]>;

// The targets are a snapshot refreshed in the background. A call made inside an open transaction never waits
// on another connection (PGlite runs one transaction at a time): its first load reads on that transaction.
let source: TargetSource | null = null;
let snapshot: { at: number; targets: StorageTarget[] } | null = null;
let pending: Promise<void> | null = null;
const clients = new Map<string, { signature: string; client: S3Client }>();

// Keep the last snapshot (or env only) and try again next call, but say why: a missing migration or a
// broken definer function would otherwise silently send every upload to the env bucket.
function warnLoadFailed(error: unknown) {
  console.warn(`[storage] could not load storage targets: ${error instanceof Error ? (error.cause instanceof Error ? error.cause.message : error.message) : String(error)}`);
}

function refresh(): Promise<void> {
  if (!source) {
    return Promise.resolve();
  }
  pending ??= source()
    .then((targets) => {
      snapshot = { at: Date.now(), targets };
    })
    .catch(warnLoadFailed)
    .finally(() => {
      pending = null;
    });
  return pending;
}

/**
 * Where the superadmin's targets come from. The app registers a `withAnonymous()` reader (src/server/db.ts),
 * the worker one on its own pool. Without a source only `env` exists (tests, scripts).
 */
export function setStorageTargetSource(next: TargetSource | null) {
  source = next;
  snapshot = null;
}

/** Reads the targets again now (after an admin changed them); resolves once the new snapshot is in place. */
export function invalidateStorageTargets(): Promise<void> {
  return refresh();
}

async function dbTargets(): Promise<StorageTarget[]> {
  if (!source) {
    return [];
  }
  if (!snapshot) {
    const tx = currentTransaction();
    // Inside a transaction, read on it (in a savepoint, so a failure leaves the caller's work intact):
    // a read on another connection would wait for this transaction on PGlite, which waits for the read
    if (tx) {
      try {
        snapshot = { at: Date.now(), targets: await tx.transaction(inner => loadStorageTargets(inner)) };
      } catch (error) {
        warnLoadFailed(error);
      }
    } else {
      await refresh();
    }
  } else if (Date.now() - snapshot.at > TARGETS_TTL_MS) {
    void refresh();
  }
  return snapshot?.targets ?? [];
}

function envTarget(): StorageTarget | null {
  const config = loadStorageConfig();
  return config
    ? { id: ENV_TARGET_ID, provider: 'other', endpoint: config.endpoint, region: config.region, bucket: config.bucket, accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey, forcePathStyle: true, active: false }
    : null;
}

async function findTarget(id: string): Promise<StorageTarget | null> {
  if (id === ENV_TARGET_ID) {
    return envTarget();
  }
  return (await dbTargets()).find(target => target.id === id) ?? null;
}

/** Where new files go: the active target, else `env`, else nowhere (uploads are switched off). */
async function activeTarget(): Promise<StorageTarget | null> {
  return (await dbTargets()).find(target => target.active) ?? envTarget();
}

/** A client for the target. B2 (and other S3-compatible stores) reject the CRC32 checksum headers newer SDKs send by default. */
export function storageClient(target: StorageTarget): S3Client {
  if (target.secretAccessKey === null) {
    throw new Error(`Storage target ${target.id} can't be used: its secret could not be decrypted (check ENCRYPTION_KEY)`);
  }
  const signature = [target.endpoint, target.region, target.accessKeyId, target.secretAccessKey, target.forcePathStyle].join('\n');
  const cached = clients.get(target.id);
  if (cached?.signature === signature) {
    return cached.client;
  }
  const client = new S3Client({
    ...(target.endpoint && { endpoint: target.endpoint }),
    region: target.region,
    credentials: { accessKeyId: target.accessKeyId, secretAccessKey: target.secretAccessKey },
    forcePathStyle: target.forcePathStyle,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  clients.set(target.id, { signature, client });
  return client;
}

/** Splits a stored reference into its target and object key. A bare key belongs to `env`. */
export function parseRef(ref: string): { targetId: string; key: string } {
  const colon = ref.indexOf(':');
  if (colon > 0 && TARGET_ID.test(ref.slice(0, colon))) {
    return { targetId: ref.slice(0, colon), key: ref.slice(colon + 1) };
  }
  return { targetId: ENV_TARGET_ID, key: ref };
}

const toRef = (targetId: string, key: string) => (targetId === ENV_TARGET_ID ? key : `${targetId}:${key}`);

/** The key prefix of a scope's files of one kind: `org/{orgId}/property/{propertyId}/id_scan/`, or `org/{orgId}/import_file/`. */
export function keyPrefix(scope: Scope, kind: UploadKind) {
  return scope.propertyId === null ? `org/${scope.orgId}/${kind}/` : `org/${scope.orgId}/property/${scope.propertyId}/${kind}/`;
}

export async function storageConfigured(): Promise<boolean> {
  return (await activeTarget()) !== null;
}

/** A reference on the active target for a key the server names itself (an invoice PDF); null without storage. */
export async function objectRef(key: string): Promise<string | null> {
  const target = await activeTarget();
  return target ? toRef(target.id, key) : null;
}

/**
 * A new, unguessable reference on the active target for an upload of `contentType`; null when the type
 * isn't allowed for the kind or there is no storage.
 */
export async function newObjectKey(scope: Scope, kind: UploadKind, contentType: string): Promise<string | null> {
  const types: Record<string, string> = UPLOAD_KINDS[kind].types;
  const extension = types[contentType];
  return extension ? objectRef(`${keyPrefix(scope, kind)}${crypto.randomUUID()}.${extension}`) : null;
}

/** Whether `ref` is one `newObjectKey()` could have made for this scope and kind (client input is checked with this). */
export function isOwnKey(scope: Scope, kind: UploadKind, ref: string): boolean {
  const { key } = parseRef(ref);
  const extensions = Object.values(UPLOAD_KINDS[kind].types).join('|');
  const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const prefix = keyPrefix(scope, kind);
  return key.startsWith(prefix) && new RegExp(`^${id}\\.(?:${extensions})$`).test(key.slice(prefix.length));
}

/** The target and key behind one of the scope's references; throws when the ref isn't the scope's or its target is gone. */
async function locate(scope: Scope, kind: UploadKind, ref: string, refused: string) {
  if (!isOwnKey(scope, kind, ref)) {
    throw new Error(`${refused}: a key outside the scope`);
  }
  const { targetId, key } = parseRef(ref);
  const target = await findTarget(targetId);
  if (!target) {
    throw new Error(`${refused}: storage target ${targetId} is not configured`);
  }
  return { client: storageClient(target), bucket: target.bucket, key };
}

/**
 * A URL the browser can PUT one file to. The content type and exact size are signed, so the upload must
 * match them. Throws when the ref isn't the scope's, its target is gone, or the size is out of bounds.
 */
export async function presignUpload(scope: Scope, kind: UploadKind, ref: string, contentType: string, bytes: number) {
  if (bytes < 1 || bytes > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Upload refused: size out of bounds');
  }
  const { client, bucket, key } = await locate(scope, kind, ref, 'Upload refused');
  return getSignedUrl(client, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, ContentLength: bytes }), { expiresIn: UPLOAD_TTL_SECONDS });
}

/** A URL the browser can GET one of the scope's files from, for a minute; saved as `filename` when given. */
export async function presignDownload(scope: Scope, kind: UploadKind, ref: string, filename?: string) {
  const { client, bucket, key } = await locate(scope, kind, ref, 'Download refused');
  // RFC 6266: an ASCII fallback, and the exact name UTF-8 encoded
  const disposition = filename
    ? `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    : undefined;
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: disposition }), { expiresIn: DOWNLOAD_TTL_SECONDS });
}

/** Stores a file the server made itself (an invoice PDF) under one of the scope's references. */
export async function putObject(scope: Scope, kind: UploadKind, ref: string, body: Uint8Array, contentType: string) {
  if (body.byteLength > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Store refused: size out of bounds');
  }
  const { client, bucket, key } = await locate(scope, kind, ref, 'Store refused');
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
}

/** The size of one of the scope's stored files, or null when there is no such object (an upload that never finished). */
export async function objectSize(scope: Scope, kind: UploadKind, ref: string): Promise<number | null> {
  const { client, bucket, key } = await locate(scope, kind, ref, 'Lookup refused');
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return head.ContentLength ?? null;
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFound' || error.name === 'NoSuchKey')) {
      return null;
    }
    throw error;
  }
}

/** Reads one of the scope's files (the import worker), refusing anything over the kind's size limit. */
export async function getObjectBytes(scope: Scope, kind: UploadKind, ref: string): Promise<Uint8Array> {
  const { client, bucket, key } = await locate(scope, kind, ref, 'Read refused');
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!object.Body || (object.ContentLength ?? 0) > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Read refused: empty or oversized object');
  }
  return object.Body.transformToByteArray();
}

/** Deletes one of the scope's files (a website photo's original once resized, or a removed photo). A missing object is not an error. */
export async function deleteObject(scope: Scope, kind: UploadKind, ref: string): Promise<void> {
  const { client, bucket, key } = await locate(scope, kind, ref, 'Delete refused');
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
