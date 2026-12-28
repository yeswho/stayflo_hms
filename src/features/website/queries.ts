import type { SiteLanguage } from './content';
import type { SiteState } from './service/website';
import type { SiteData, SitePhoto, SiteRoomType } from './site';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { asc, eq } from 'drizzle-orm';
import { property, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { getObjectBytes, storageConfigured } from '@/server/storage';
import { listPhotos, readPhoto } from './service/photos';
import { loadSite } from './service/website';
import { hhmm, siteRooms } from './site';
import 'server-only';

export type WebsiteEditorView = SiteState & {
  photos: Awaited<ReturnType<typeof listPhotos>>;
  roomTypes: SiteRoomType[];
  storage: boolean;
};

async function roomTypes(tx: DbExecutor, propertyId: string): Promise<SiteRoomType[]> {
  return tx
    .select({ id: roomType.id, name: roomType.name, maxOccupancy: roomType.maxOccupancy, maxAdults: roomType.maxAdults, maxChildren: roomType.maxChildren, sort: roomType.sort, isActive: roomType.isActive })
    .from(roomType)
    .where(eq(roomType.propertyId, propertyId))
    .orderBy(asc(roomType.sort), asc(roomType.name));
}

/** Settings → Website (Unit 10.1): the draft, its publication, the photo library and the room types. */
export async function getWebsiteEditor(ctx: TenantContext): Promise<WebsiteEditorView> {
  // Before the transaction: the first storage lookup may need its own connection
  const storage = await storageConfigured();
  return withTenant(ctx, async tx => ({
    ...(await loadSite(tx, ctx.propertyId)),
    photos: await listPhotos(tx, ctx.propertyId),
    roomTypes: await roomTypes(tx, ctx.propertyId),
    storage,
  }));
}

/**
 * What the preview renders: the draft, or the published copy (null when the site was never published). The
 * caller adds the brand colour and the URLs, which depend on where the page is served.
 */
export async function getSiteContent(ctx: TenantContext, view: 'draft' | 'published', language: SiteLanguage): Promise<Omit<SiteData, 'brandColor' | 'photoBase' | 'languageHrefs'> | null> {
  return withTenant(ctx, async (tx) => {
    const site = await loadSite(tx, ctx.propertyId);
    const content = view === 'draft' ? site.content : site.publishedContent;
    const template = view === 'draft' ? site.template : site.publishedTemplate;
    if (!content || !template) {
      return null;
    }
    const [row] = await tx.select({ name: property.name, address: property.address, checkinTime: property.checkinTime, checkoutTime: property.checkoutTime }).from(property).where(eq(property.id, ctx.propertyId));
    const photos: Record<string, SitePhoto> = {};
    for (const photo of await listPhotos(tx, ctx.propertyId)) {
      photos[photo.id] = { width: photo.width, height: photo.height, smallWidth: photo.smallWidth, smallHeight: photo.smallHeight };
    }
    return {
      template,
      content,
      language,
      property: { name: row!.name, address: row!.address, checkinTime: hhmm(row!.checkinTime), checkoutTime: hhmm(row!.checkoutTime) },
      rooms: siteRooms(content, await roomTypes(tx, ctx.propertyId)),
      photos,
    };
  });
}

/** One copy of one of the property's photographs, for the preview's image route; null when there is none or it can't be read. */
export async function getWebsitePhoto(ctx: TenantContext, mediaId: string, size: 'large' | 'small'): Promise<Uint8Array | null> {
  const key = await withTenant(ctx, tx => readPhoto(tx, ctx, mediaId, size));
  if (!key) {
    return null;
  }
  try {
    return await getObjectBytes({ orgId: ctx.orgId, propertyId: ctx.propertyId }, 'website_image', key);
  } catch {
    return null;
  }
}
