import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadStorageConfig } from '@/libs/StorageEnv';
import 'server-only';

// Object storage (ARCHITECTURE §2): one private S3-compatible bucket (Cloudflare R2 by default). The browser
// uploads and downloads directly with short-lived presigned URLs, so files never pass through the app.
// Every key starts with `org/{orgId}/`, and a tenant can only sign keys under its own prefix.

/** What may be uploaded, by kind: the content types allowed and the size limit. */
export const UPLOAD_KINDS = {
  id_scan: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }, maxBytes: 10 * 1024 * 1024 },
  /** Written by the worker (Unit 4.8), named after the invoice id; never uploaded by a browser. */
  invoice_pdf: { types: { 'application/pdf': 'pdf' }, maxBytes: 5 * 1024 * 1024 },
  /** Report exports (Unit 4.11), written by the worker, named after the export id. */
  report_export: { types: { 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' }, maxBytes: 20 * 1024 * 1024 },
  /** Data migration files (FR-15.1, Unit 6.1): uploaded by the browser, read by the import worker. */
  import_file: { types: { 'text/csv': 'csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx' }, maxBytes: 20 * 1024 * 1024 },
} as const;
export type UploadKind = keyof typeof UPLOAD_KINDS;

/** How long a presigned URL works. Long enough to upload a phone photo on a slow line, short enough not to leak. */
const UPLOAD_TTL_SECONDS = 5 * 60;
const DOWNLOAD_TTL_SECONDS = 60;

/** A property's files, or (propertyId null) the group's own, such as a guest import. */
type Scope = { orgId: string; propertyId: string | null };

/** The key prefix of a scope's files of one kind: `org/{orgId}/property/{propertyId}/id_scan/`, or `org/{orgId}/import_file/`. */
export function keyPrefix(scope: Scope, kind: UploadKind) {
  return scope.propertyId === null ? `org/${scope.orgId}/${kind}/` : `org/${scope.orgId}/property/${scope.propertyId}/${kind}/`;
}

/** A new, unguessable key for an upload of `contentType`; null when the type isn't allowed for the kind. */
export function newObjectKey(scope: Scope, kind: UploadKind, contentType: string): string | null {
  const types: Record<string, string> = UPLOAD_KINDS[kind].types;
  const extension = types[contentType];
  return extension ? `${keyPrefix(scope, kind)}${crypto.randomUUID()}.${extension}` : null;
}

/** Whether `key` is one `newObjectKey()` could have made for this scope and kind (client input is checked with this). */
export function isOwnKey(scope: Scope, kind: UploadKind, key: string): boolean {
  const extensions = Object.values(UPLOAD_KINDS[kind].types).join('|');
  const id = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const prefix = keyPrefix(scope, kind);
  return key.startsWith(prefix) && new RegExp(`^${id}\\.(?:${extensions})$`).test(key.slice(prefix.length));
}

let client: S3Client | undefined;

/** The bucket and its client, or null when storage isn't configured (uploads are then switched off). */
function bucket() {
  const config = loadStorageConfig();
  if (!config) {
    return null;
  }
  client ??= new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    forcePathStyle: true,
  });
  return { client, name: config.bucket };
}

export const storageConfigured = () => bucket() !== null;

/**
 * A URL the browser can PUT one file to. The content type and exact size are signed, so the upload must
 * match them. Throws when storage isn't configured or the key isn't the scope's.
 */
export async function presignUpload(scope: Scope, kind: UploadKind, key: string, contentType: string, bytes: number) {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key) || bytes < 1 || bytes > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Upload refused: storage not configured, or a key, type or size out of bounds');
  }
  return getSignedUrl(target.client, new PutObjectCommand({ Bucket: target.name, Key: key, ContentType: contentType, ContentLength: bytes }), { expiresIn: UPLOAD_TTL_SECONDS });
}

/** A URL the browser can GET one of the scope's files from, for a minute; saved as `filename` when given. */
export async function presignDownload(scope: Scope, kind: UploadKind, key: string, filename?: string) {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key)) {
    throw new Error('Download refused: storage not configured, or a key outside the scope');
  }
  // RFC 6266: an ASCII fallback, and the exact name UTF-8 encoded
  const disposition = filename
    ? `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    : undefined;
  return getSignedUrl(target.client, new GetObjectCommand({ Bucket: target.name, Key: key, ResponseContentDisposition: disposition }), { expiresIn: DOWNLOAD_TTL_SECONDS });
}

/** Stores a file the server made itself (an invoice PDF) under one of the scope's keys. */
export async function putObject(scope: Scope, kind: UploadKind, key: string, body: Uint8Array, contentType: string) {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key) || body.byteLength > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Store refused: storage not configured, or a key or size out of bounds');
  }
  await target.client.send(new PutObjectCommand({ Bucket: target.name, Key: key, Body: body, ContentType: contentType }));
}

/** The size of one of the scope's stored files, or null when there is no such object (an upload that never finished). */
export async function objectSize(scope: Scope, kind: UploadKind, key: string): Promise<number | null> {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key)) {
    throw new Error('Lookup refused: storage not configured, or a key outside the scope');
  }
  try {
    const head = await target.client.send(new HeadObjectCommand({ Bucket: target.name, Key: key }));
    return head.ContentLength ?? null;
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFound' || error.name === 'NoSuchKey')) {
      return null;
    }
    throw error;
  }
}

/** Reads one of the scope's files (the import worker), refusing anything over the kind's size limit. */
export async function getObjectBytes(scope: Scope, kind: UploadKind, key: string): Promise<Uint8Array> {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key)) {
    throw new Error('Read refused: storage not configured, or a key outside the scope');
  }
  const object = await target.client.send(new GetObjectCommand({ Bucket: target.name, Key: key }));
  if (!object.Body || (object.ContentLength ?? 0) > UPLOAD_KINDS[kind].maxBytes) {
    throw new Error('Read refused: empty or oversized object');
  }
  return object.Body.transformToByteArray();
}
