import type { SiteLanguage } from './content';
import type { SiteData } from './site';
import type { AvailabilityResult } from '@/features/rates';
import { toDecimalString } from '@/utils/money';
import { pick } from './content';
import { siteAddress } from './site';

// Search-engine data for a published site (Unit 10.2): the page's title and description, and schema.org JSON-LD.
// Pure: built from what the template renders, so a search engine reads what a guest sees.

/** The page title: the site's own SEO title, else the hotel's name. */
export const siteTitle = (data: SiteData) => pick(data.content.seo.title, data.language) || data.property.name;

/** The description: the site's own, else the hero's tagline, else none. */
export const siteDescription = (data: SiteData) =>
  pick(data.content.seo.description, data.language) || pick(data.content.hero.tagline, data.language) || undefined;

/** The share image: the hero photograph's large copy, else the first gallery photograph's. */
export function shareImage(data: SiteData) {
  const image = [data.content.hero.image, ...data.content.gallery].find(ref => ref && data.photos[ref.mediaId]);
  if (!image) {
    return null;
  }
  const photo = data.photos[image.mediaId]!;
  return { path: `${data.photoBase}/${image.mediaId}/large`, width: photo.width, height: photo.height, alt: pick(image.alt, data.language) || data.property.name };
}

type JsonLd = Record<string, unknown>;

function hotel(data: SiteData, origin: string): JsonLd {
  const { phone, email } = data.content.contact;
  const lines = siteAddress(data.content, data.property.address, data.language);
  const { address } = data.property;
  const share = shareImage(data);
  return {
    '@type': 'Hotel',
    'name': data.property.name,
    'url': `${origin}${data.languageHrefs[data.language]}`,
    'description': siteDescription(data),
    'image': share ? `${origin}${share.path}` : undefined,
    'telephone': phone || undefined,
    'email': email || undefined,
    'address': lines.length > 0
      ? {
          '@type': 'PostalAddress',
          'streetAddress': address.line1 ?? lines[0],
          'addressLocality': address.city,
          'addressRegion': address.district ?? address.province,
        }
      : undefined,
    'checkinTime': data.property.checkinTime,
    'checkoutTime': data.property.checkoutTime,
    // The content schema allows only the fixed amenity keys; their English words name them for search engines
    'amenityFeature': data.content.amenities.map(key => ({ '@type': 'LocationFeatureSpecification', 'name': key.replaceAll('_', ' '), 'value': true })),
    'availableLanguage': ['en', 'ne'] satisfies SiteLanguage[],
  };
}

const json = (value: JsonLd) => JSON.parse(JSON.stringify(value)) as JsonLd;

/** The home page's JSON-LD: the hotel, its room types and an offer of each, leading to the dates-and-prices page. */
export function homeJsonLd(data: SiteData, origin: string): JsonLd {
  return json({
    '@context': 'https://schema.org',
    ...hotel(data, origin),
    'containsPlace': data.rooms.map(room => ({
      '@type': 'HotelRoom',
      'name': room.name,
      'description': pick(room.description, data.language) || undefined,
      'occupancy': { '@type': 'QuantitativeValue', 'maxValue': room.maxOccupancy },
    })),
    'makesOffer': data.searchHref
      ? data.rooms.map(room => ({ '@type': 'Offer', 'itemOffered': { '@type': 'HotelRoom', 'name': room.name }, 'url': `${origin}${data.searchHref}` }))
      : undefined,
  });
}

/** The dates-and-prices page's JSON-LD: the hotel with an Offer, priced for the stay, per room type and plan on sale. */
export function offersJsonLd(data: SiteData, origin: string, result: AvailabilityResult, stay: { arrival: string; departure: string }): JsonLd | null {
  if (!result.ok) {
    return null;
  }
  const shown = new Set(data.rooms.map(room => room.id));
  const offers = result.types
    .filter(type => shown.has(type.id) && type.remaining > 0)
    .flatMap(type => type.plans.flatMap(plan => (plan.quote.ok
      ? [{
          '@type': 'Offer',
          'name': `${type.name} · ${plan.name}`,
          'price': toDecimalString(plan.quote.totalMinor, result.currency),
          'priceCurrency': result.currency,
          'availability': 'https://schema.org/InStock',
          'validFrom': stay.arrival,
          'validThrough': stay.departure,
          'itemOffered': { '@type': 'HotelRoom', 'name': type.name },
        }]
      : [])));
  return offers.length === 0 ? null : json({ '@context': 'https://schema.org', ...hotel(data, origin), 'makesOffer': offers });
}

/** JSON-LD for a `<script>`: `<` escaped so hotel text can't close the tag. */
export const jsonLdScript = (value: JsonLd) => JSON.stringify(value).replaceAll('<', '\\u003c');
