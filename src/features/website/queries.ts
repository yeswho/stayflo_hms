import type { SiteLanguage } from './content';
import type { DomainView } from './domain';
import type { SiteState } from './service/website';
import type { SiteData, SitePhoto, SiteRoomType } from './site';
import type { AvailabilityResult, AvailabilitySearch, QuoteScope } from '@/features/rates';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { asc, eq, sql } from 'drizzle-orm';
import { cache } from 'react';
import { onlineGateways } from '@/features/payments';
import { availabilityIn } from '@/features/rates';
import { isSiteSlug, normalizeHostname } from '@/libs/SiteHost';
import { organization, property, roomType, website } from '@/models/Schema';
import { withAnonymous, withTenant } from '@/server/db';
import { getObjectBytes, storageConfigured } from '@/server/storage';
import { mediaInUse } from './content';
import { loadDomain } from './service/domains';
import { listPhotos, readPhoto } from './service/photos';
import { loadSite } from './service/website';
import { hhmm, siteRooms } from './site';
import 'server-only';

export type WebsiteEditorView = SiteState & {
  photos: Awaited<ReturnType<typeof listPhotos>>;
  roomTypes: SiteRoomType[];
  storage: boolean;
  /** Gateways ready to take online payments on the site in the property's currency (Unit 10.3). */
  gateways: string[];
  /** The hotel's own domain (Unit 10.4); null when it has none. */
  domain: DomainView | null;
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
    gateways: await onlineGateways(tx, ctx, ctx.currency),
    domain: await loadDomain(tx, ctx),
  }));
}

/** What a template renders, minus the URLs that depend on where the page is served. */
export type SiteContent = Omit<SiteData, 'photoBase' | 'languageHrefs' | 'searchHref'>;

/** The draft or the published copy of a property's site, with its property data. Null when that copy doesn't exist. */
async function siteContentIn(tx: DbExecutor, scope: { orgId: string; propertyId: string }, view: 'draft' | 'published', language: SiteLanguage): Promise<SiteContent | null> {
  const site = await loadSite(tx, scope.propertyId);
  const content = view === 'draft' ? site.content : site.publishedContent;
  const template = view === 'draft' ? site.template : site.publishedTemplate;
  if (!content || !template) {
    return null;
  }
  const [row] = await tx.select({ name: property.name, address: property.address, checkinTime: property.checkinTime, checkoutTime: property.checkoutTime }).from(property).where(eq(property.id, scope.propertyId));
  const [org] = await tx.select({ branding: organization.branding }).from(organization).where(eq(organization.id, scope.orgId));
  const photos: Record<string, SitePhoto> = {};
  for (const photo of await listPhotos(tx, scope.propertyId)) {
    photos[photo.id] = { width: photo.width, height: photo.height, smallWidth: photo.smallWidth, smallHeight: photo.smallHeight };
  }
  return {
    template,
    content,
    language,
    property: { name: row!.name, address: row!.address, checkinTime: hhmm(row!.checkinTime), checkoutTime: hhmm(row!.checkoutTime) },
    rooms: siteRooms(content, await roomTypes(tx, scope.propertyId)),
    photos,
    brandColor: org?.branding.primaryColor ?? null,
  };
}

/** What the preview renders: the draft, or the published copy (null when the site was never published). */
export function getSiteContent(ctx: TenantContext, view: 'draft' | 'published', language: SiteLanguage): Promise<SiteContent | null> {
  return withTenant(ctx, tx => siteContentIn(tx, ctx, view, language));
}

/**
 * The website's availability search (Unit 10.2): the staff search (`availabilityIn`, so the same prices to the
 * paisa) restricted to the plans marked bookable online. `scope` comes from the resolved site or the session,
 * never from the request.
 */
export function searchSiteAvailability(scope: QuoteScope, search: AvailabilitySearch): Promise<AvailabilityResult> {
  return withTenant(scope, tx => availabilityIn(tx, scope, search, undefined, { onlineOnly: true }));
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

// The public website (Unit 10.2, ADR-031). No session: `stayflo_resolve_site` (by its address) or, on the
// hotel's own domain, `stayflo_resolve_site_domain` (Unit 10.4), both SECURITY DEFINER and run in
// withAnonymous, turn the request into the org and property of a published site, and everything after runs in
// withTenant for that org. Two transactions one after the other, never nested (PGlite runs one at a time).

/**
 * A published site as the resolver found it: its tenant, its address and its own domain once connected (where
 * guests are sent). The key that found it is a site address (no dot) or a hostname (with dots), as the proxy's
 * rewrite puts it in the path.
 */
export type SiteRef = { orgId: string; propertyId: string; slug: string; domain: string | null };

export type PublicSite = SiteContent & {
  slug: string;
  /** The hotel's own domain when connected (Unit 10.4): the canonical address. */
  domain: string | null;
  quoteScope: QuoteScope;
  /** When the published copy was made, for the sitemap. */
  publishedAt: string;
  country: string;
};

export async function resolveSite(key: string): Promise<SiteRef | null> {
  const bySlug = isSiteSlug(key);
  const hostname = bySlug ? null : normalizeHostname(key);
  if (!bySlug && (!hostname || hostname !== key || !key.includes('.'))) {
    return null;
  }
  return withAnonymous(async (tx) => {
    const result = bySlug
      ? await tx.execute(sql`select org_id, property_id, slug, domain from stayflo_resolve_site(${key})`)
      : await tx.execute(sql`select org_id, property_id, slug, domain from stayflo_resolve_site_domain(${key})`);
    // node-postgres and PGlite both return `{ rows }`
    const [row] = (result as unknown as { rows: { org_id: string; property_id: string; slug: string; domain: string | null }[] }).rows;
    return row ? { orgId: row.org_id, propertyId: row.property_id, slug: row.slug, domain: row.domain } : null;
  });
}

/**
 * A published site by its address or its own domain, as guests see it; null for an unknown, unpublished or
 * closed one. Once per request.
 */
export const getPublicSite = cache(async (key: string, language: SiteLanguage): Promise<PublicSite | null> => {
  const ref = await resolveSite(key);
  if (!ref) {
    return null;
  }
  return withTenant(ref, async (tx) => {
    const content = await siteContentIn(tx, ref, 'published', language);
    const [row] = await tx
      .select({ currency: property.currency, businessDate: property.currentBusinessDate, country: property.country, publishedAt: website.publishedAt })
      .from(property)
      .innerJoin(website, eq(website.propertyId, property.id))
      .where(eq(property.id, ref.propertyId));
    if (!content || !row?.publishedAt) {
      return null;
    }
    return {
      ...content,
      slug: ref.slug,
      domain: ref.domain,
      quoteScope: { orgId: ref.orgId, propertyId: ref.propertyId, currency: row.currency, businessDate: row.businessDate },
      publishedAt: row.publishedAt.toISOString(),
      country: row.country,
    };
  });
});

/**
 * One copy of a photograph the published site shows; null for any other (a draft's or the library's
 * photographs stay private until published), or one that can't be read.
 */
export async function getPublicSitePhoto(site: string, mediaId: string, size: 'large' | 'small'): Promise<Uint8Array | null> {
  const ref = await resolveSite(site);
  if (!ref) {
    return null;
  }
  const key = await withTenant(ref, async (tx) => {
    const site = await loadSite(tx, ref.propertyId);
    return site.publishedContent && mediaInUse(site.publishedContent).has(mediaId) ? readPhoto(tx, ref, mediaId, size) : null;
  });
  if (!key) {
    return null;
  }
  try {
    return await getObjectBytes(ref, 'website_image', key);
  } catch {
    return null;
  }
}
