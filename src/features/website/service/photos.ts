import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { and, count, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { website, websiteMedia } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { deleteObject, getObjectBytes, isOwnKey, newObjectKey, parseRef, putObject, UPLOAD_KINDS } from '@/server/storage';
import { sniffImage } from '@/utils/sniffImage';
import { mediaInUse, upgradeContent } from '../content';
import { MEDIA_LIMIT, PHOTO_MIN_EDGE } from '../model';
import 'server-only';

// The site's photographs (Unit 10.1, ARCHITECTURE §7.6). The browser uploads the original under the
// property's prefix (`website_upload`); adding it here checks what the bytes really are, makes two WebP copies
// without the camera's metadata (a phone photo's EXIF can carry where it was taken), stores them as
// `website_image` and deletes the original.

type Audit = (entry: AuditEntry) => Promise<void>;
type Ctx = { orgId: string; propertyId: string; userId: string };

/** The long edge of each copy, in pixels: `large` fills a 1440 screen at 2x density at most once cropped, `small` a card. */
const LARGE_EDGE = 2400;
const SMALL_EDGE = 1200;
const QUALITY = 80;
/** Refuse images that would take too much memory to decode (a 60 MP panorama is already generous). */
const MAX_INPUT_PIXELS = 60_000_000;

const scopeOf = (ctx: Ctx) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId });

const invalid = (message: string, reason: string) => new DomainError('VALIDATION_ERROR', message, { fieldErrors: { key: [reason] } });

/** Two WebP copies of a photograph, turned upright by its orientation tag, with every metadata block dropped. */
async function resizePhoto(bytes: Uint8Array) {
  const copy = (edge: number) => sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
    .rotate()
    .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: QUALITY })
    .toBuffer({ resolveWithObject: true });
  const large = await copy(LARGE_EDGE);
  const small = await copy(SMALL_EDGE);
  return {
    large: { data: new Uint8Array(large.data), width: large.info.width, height: large.info.height },
    small: { data: new Uint8Array(small.data), width: small.info.width, height: small.info.height },
  };
}

export type PhotoView = { id: string; width: number; height: number; smallWidth: number; smallHeight: number; createdAt: string };

const view = (row: typeof websiteMedia.$inferSelect): PhotoView => ({
  id: row.id,
  width: row.width,
  height: row.height,
  smallWidth: row.smallWidth,
  smallHeight: row.smallHeight,
  createdAt: row.createdAt.toISOString(),
});

/** Adds an uploaded photograph to the property's library. */
export async function addPhoto(ctx: Ctx, tx: DbExecutor, input: { key: string }, audit: Audit): Promise<PhotoView> {
  const scope = scopeOf(ctx);
  if (!isOwnKey(scope, 'website_upload', input.key)) {
    throw invalid('This photo was not uploaded for this property.', 'foreign');
  }
  const [held] = await tx.select({ n: count() }).from(websiteMedia).where(eq(websiteMedia.propertyId, ctx.propertyId));
  if ((held?.n ?? 0) >= MEDIA_LIMIT) {
    throw invalid(`The site already has ${MEDIA_LIMIT} photos. Remove one first.`, 'limit');
  }

  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(scope, 'website_upload', input.key);
  } catch {
    throw invalid('The photo upload did not finish. Upload it again.', 'missing');
  }
  // The extension in the key comes from the declared type; the bytes must agree with it
  const declared = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[parseRef(input.key).key.split('.').pop() ?? ''];
  if (!declared || sniffImage(bytes) !== declared) {
    throw invalid('The photo must be a JPEG, PNG or WebP image.', 'type');
  }

  let copies: Awaited<ReturnType<typeof resizePhoto>>;
  try {
    copies = await resizePhoto(bytes);
  } catch {
    throw invalid('This image could not be read. Export it again as a JPEG and upload that.', 'unreadable');
  }
  if (Math.max(copies.large.width, copies.large.height) < PHOTO_MIN_EDGE) {
    throw invalid(`The photo is too small. Use one at least ${PHOTO_MIN_EDGE} pixels on its long side.`, 'small');
  }
  if (copies.large.data.byteLength > UPLOAD_KINDS.website_image.maxBytes) {
    throw invalid('The photo is too detailed to store. Export it again at a lower quality.', 'large');
  }

  const largeKey = await newObjectKey(scope, 'website_image', 'image/webp');
  const smallKey = await newObjectKey(scope, 'website_image', 'image/webp');
  if (!largeKey || !smallKey) {
    throw new DomainError('CONFLICT', 'File storage is not set up, so photos cannot be stored.');
  }
  await putObject(scope, 'website_image', largeKey, copies.large.data, 'image/webp');
  await putObject(scope, 'website_image', smallKey, copies.small.data, 'image/webp');

  const [row] = await tx.insert(websiteMedia).values({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    largeKey,
    smallKey,
    width: copies.large.width,
    height: copies.large.height,
    smallWidth: copies.small.width,
    smallHeight: copies.small.height,
    bytes: copies.large.data.byteLength + copies.small.data.byteLength,
    createdBy: ctx.userId,
  }).returning();
  await audit({ action: 'website.media.add', entityType: 'website_media', entityId: row!.id, after: { width: row!.width, height: row!.height, bytes: row!.bytes } });

  // The original may carry the camera's metadata; nothing reads it again. A failed delete leaves an orphan, not an error
  await deleteObject(scope, 'website_upload', input.key).catch(() => undefined);
  return view(row!);
}

/** Removes a photograph the draft and the published site no longer use. */
export async function removePhoto(ctx: Ctx, tx: DbExecutor, input: { mediaId: string }, audit: Audit) {
  const [site] = await tx.select({ content: website.content, publishedContent: website.publishedContent }).from(website).where(eq(website.propertyId, ctx.propertyId)).for('update');
  const [photo] = await tx.select().from(websiteMedia).where(and(eq(websiteMedia.propertyId, ctx.propertyId), eq(websiteMedia.id, input.mediaId)));
  if (!photo) {
    throw new DomainError('NOT_FOUND', 'This photo was already removed.');
  }
  if (site && (mediaInUse(upgradeContent(site.content)).has(photo.id) || (site.publishedContent && mediaInUse(upgradeContent(site.publishedContent)).has(photo.id)))) {
    throw new DomainError('CONFLICT', 'The site uses this photo. Take it out of the draft and publish before removing it.', { fieldErrors: { mediaId: ['in_use'] } });
  }
  await tx.delete(websiteMedia).where(eq(websiteMedia.id, photo.id));
  await audit({ action: 'website.media.remove', entityType: 'website_media', entityId: photo.id, before: { width: photo.width, height: photo.height, bytes: photo.bytes } });
  const scope = scopeOf(ctx);
  await deleteObject(scope, 'website_image', photo.largeKey).catch(() => undefined);
  await deleteObject(scope, 'website_image', photo.smallKey).catch(() => undefined);
  return { mediaId: photo.id };
}

/** The bytes of one copy of a photograph, for the preview's image route; null when there is none. */
export async function readPhoto(tx: DbExecutor, ctx: { orgId: string; propertyId: string }, mediaId: string, size: 'large' | 'small') {
  const [photo] = await tx.select({ largeKey: websiteMedia.largeKey, smallKey: websiteMedia.smallKey }).from(websiteMedia).where(and(eq(websiteMedia.propertyId, ctx.propertyId), eq(websiteMedia.id, mediaId)));
  return photo ? (size === 'large' ? photo.largeKey : photo.smallKey) : null;
}

export async function listPhotos(tx: DbExecutor, propertyId: string): Promise<PhotoView[]> {
  const rows = await tx.select().from(websiteMedia).where(eq(websiteMedia.propertyId, propertyId)).orderBy(websiteMedia.createdAt);
  return rows.map(view);
}
