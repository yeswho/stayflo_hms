import type { BookingView } from './service/manage';
import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { upgradeContent } from '@/features/website';
import { publicOrigin } from '@/libs/SiteHost';
import { property, website, websiteDomain } from '@/models/Schema';
import { bookingToken } from './link';
import { bookingPath } from './service/checkout';
import { bookingViewIn } from './service/manage';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

export type BookingEmail = {
  booking: BookingView;
  hotel: { name: string; email: string | null; phone: string | null; siteUrl: string | null };
  /** The guest's link to their booking's page; null without SITE_DOMAIN or ENCRYPTION_KEY. */
  link: string | null;
};

/**
 * What a guest's email about their website booking says (Unit 10.3, ADR-032), read in the worker's tenant
 * transaction: the booking as its page shows it, the hotel's contact from the published site (the reply-to),
 * and the booking's link on the hotel's own address.
 */
export async function bookingEmailIn(tx: DbExecutor, scope: Scope, reservationId: string, siteDomain: string | undefined): Promise<BookingEmail | null> {
  const booking = await bookingViewIn(tx, scope, reservationId);
  if (!booking) {
    return null;
  }
  const [row] = await tx
    .select({ name: property.name, slug: website.slug, published: website.published, content: website.publishedContent, domain: websiteDomain.hostname })
    .from(property)
    .leftJoin(website, eq(website.propertyId, property.id))
    .leftJoin(websiteDomain, and(eq(websiteDomain.propertyId, property.id), eq(websiteDomain.status, 'active')))
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  const contact = row?.content ? upgradeContent(row.content).contact : null;
  // The hotel's own domain once connected (Unit 10.4), else its subdomain
  const origin = row?.slug && row.published && siteDomain ? publicOrigin({ slug: row.slug, domain: row.domain }, siteDomain) : null;
  const token = origin ? bookingToken(scope, reservationId) : null;
  return {
    booking,
    hotel: { name: row?.name ?? '', email: contact?.email || null, phone: contact?.phone || null, siteUrl: origin },
    link: origin && token ? new URL(bookingPath(booking.language, token), origin).toString() : null,
  };
}
