import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Env } from '@/libs/Env';
import 'server-only';

// Object storage (ARCHITECTURE §2): one private S3-compatible bucket (Cloudflare R2 by default). The browser
// uploads and downloads directly with short-lived presigned URLs, so files never pass through the app.
// Every key starts with `org/{orgId}/`, and a tenant can only sign keys under its own prefix.

/** What may be uploaded, by kind: the content types allowed and the size limit. */
export const UPLOAD_KINDS = {
  id_scan: { types: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' }, maxBytes: 10 * 1024 * 1024 },
} as const;
export type UploadKind = keyof typeof UPLOAD_KINDS;

/** How long a presigned URL works. Long enough to upload a phone photo on a slow line, short enough not to leak. */
const UPLOAD_TTL_SECONDS = 5 * 60;
const DOWNLOAD_TTL_SECONDS = 60;

type Scope = { orgId: string; propertyId: string };

/** The key prefix of a property's files of one kind: `org/{orgId}/property/{propertyId}/id_scan/`. */
export function keyPrefix(scope: Scope, kind: UploadKind) {
  return `org/${scope.orgId}/property/${scope.propertyId}/${kind}/`;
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
  if (!Env.S3_ENDPOINT || !Env.S3_BUCKET || !Env.S3_ACCESS_KEY_ID || !Env.S3_SECRET_ACCESS_KEY) {
    return null;
  }
  client ??= new S3Client({
    endpoint: Env.S3_ENDPOINT,
    region: Env.S3_REGION,
    credentials: { accessKeyId: Env.S3_ACCESS_KEY_ID, secretAccessKey: Env.S3_SECRET_ACCESS_KEY },
    forcePathStyle: true,
  });
  return { client, name: Env.S3_BUCKET };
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

/** A URL the browser can GET one of the scope's files from, for a minute. */
export async function presignDownload(scope: Scope, kind: UploadKind, key: string) {
  const target = bucket();
  if (!target || !isOwnKey(scope, kind, key)) {
    throw new Error('Download refused: storage not configured, or a key outside the scope');
  }
  return getSignedUrl(target.client, new GetObjectCommand({ Bucket: target.name, Key: key }), { expiresIn: DOWNLOAD_TTL_SECONDS });
}
