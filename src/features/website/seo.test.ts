import type { SiteData } from './site';
import type { AvailabilityResult } from '@/features/rates';
import { describe, expect, it } from 'vitest';
import { emptyContent, upgradeContent } from './content';
import { readSiteSearch } from './search';
import { homeJsonLd, jsonLdScript, offersJsonLd, shareImage, siteDescription, siteTitle } from './seo';

const DLX = '00000000-0000-4000-8000-0000000000d1';
const TWN = '00000000-0000-4000-8000-0000000000d2';
const HERO = '00000000-0000-4000-8000-0000000000a1';
const ORIGIN = 'https://fewa.stayflo.com';

const site = (content = emptyContent()): SiteData => ({
  template: 'classic',
  content,
  language: 'en',
  property: { name: 'Fewa Lakeside', address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski' }, checkinTime: '14:00', checkoutTime: '12:00' },
  rooms: [{ id: DLX, name: 'Deluxe lake view', maxOccupancy: 3, description: { en: 'A balcony over the water.', ne: '' }, image: null }],
  photos: { [HERO]: { width: 2400, height: 1600, smallWidth: 1200, smallHeight: 800 } },
  brandColor: null,
  photoBase: '/photo',
  languageHrefs: { en: '/', ne: '/ne' },
  searchHref: '/availability',
});

const full = upgradeContent({
  version: 1,
  hero: { headline: { en: 'Rooms on the lake' }, tagline: { en: 'Five minutes from the boats.' }, image: { mediaId: HERO, alt: { en: 'The lake at dawn' } } },
  amenities: ['wifi', 'lake_view'],
  contact: { phone: '+977 61 465300', email: 'stay@fewa.example' },
  seo: { title: { en: 'Fewa Lakeside Hotel, Pokhara' }, description: { en: 'A family hotel on Phewa Lake.' } },
});

const quoteOk = (totalMinor: bigint) => ({ ok: true as const, nights: [], subtotalMinor: totalMinor, taxes: [], totalMinor });

describe('website SEO (Unit 10.2)', () => {
  it('takes the title, description and share image from the content, else the hotel', () => {
    expect(siteTitle(site())).toBe('Fewa Lakeside');
    expect(siteDescription(site())).toBeUndefined();
    expect(shareImage(site())).toBeNull();

    expect(siteTitle(site(full))).toBe('Fewa Lakeside Hotel, Pokhara');
    expect(siteDescription(site(full))).toBe('A family hotel on Phewa Lake.');
    expect(shareImage(site(full))).toEqual({ path: `/photo/${HERO}/large`, width: 2400, height: 1600, alt: 'The lake at dawn' });
  });

  it('describes the hotel and its rooms as schema.org Hotel, leaving out what is empty', () => {
    const empty = homeJsonLd(site(), ORIGIN);

    expect(empty).toMatchObject({ '@context': 'https://schema.org', '@type': 'Hotel', 'name': 'Fewa Lakeside', 'url': `${ORIGIN}/`, 'checkinTime': '14:00' });
    expect(empty).not.toHaveProperty('telephone');
    expect(empty).not.toHaveProperty('image');

    const ld = homeJsonLd(site(full), ORIGIN);

    expect(ld).toMatchObject({
      telephone: '+977 61 465300',
      image: `${ORIGIN}/photo/${HERO}/large`,
      address: { '@type': 'PostalAddress', 'streetAddress': 'Lakeside Road', 'addressLocality': 'Pokhara', 'addressRegion': 'Kaski' },
      amenityFeature: [{ name: 'wifi', value: true }, { name: 'lake view', value: true }],
      containsPlace: [{ '@type': 'HotelRoom', 'name': 'Deluxe lake view', 'occupancy': { maxValue: 3 } }],
      makesOffer: [{ '@type': 'Offer', 'url': `${ORIGIN}/availability` }],
    });
  });

  it('prices an Offer per room and plan on sale, only for the rooms the site shows', () => {
    const result: AvailabilityResult = {
      ok: true,
      nights: 2,
      currency: 'NPR',
      types: [
        { id: DLX, code: 'DLX', name: 'Deluxe lake view', maxOccupancy: 3, remaining: 2, overbooking: false, plans: [
          { id: 'p1', code: 'BAR', name: 'Bed and breakfast', mealPlan: 'CP', taxInclusive: true, quote: quoteOk(1_250_000n) },
          { id: 'p2', code: 'NREF', name: 'Non-refundable', mealPlan: 'EP', taxInclusive: true, quote: { ok: false, problems: [{ reason: 'min_los', value: 3, night: '2027-01-05' }], nights: [] } },
        ] },
        // Not on the site
        { id: TWN, code: 'TWN', name: 'Garden twin', maxOccupancy: 2, remaining: 4, overbooking: false, plans: [
          { id: 'p1', code: 'BAR', name: 'Bed and breakfast', mealPlan: 'CP', taxInclusive: true, quote: quoteOk(900_000n) },
        ] },
      ],
    };
    const ld = offersJsonLd(site(full), ORIGIN, result, { arrival: '2027-01-05', departure: '2027-01-07' });

    expect(ld?.makesOffer).toEqual([{
      '@type': 'Offer',
      'name': 'Deluxe lake view · Bed and breakfast',
      'price': '12500.00',
      'priceCurrency': 'NPR',
      'availability': 'https://schema.org/InStock',
      'validFrom': '2027-01-05',
      'validThrough': '2027-01-07',
      'itemOffered': { '@type': 'HotelRoom', 'name': 'Deluxe lake view' },
    }]);
    expect(offersJsonLd(site(), ORIGIN, { ok: false, reason: 'past', date: '2027-01-01' }, { arrival: '2026-12-01', departure: '2026-12-02' })).toBeNull();
  });

  it('escapes `<` so hotel text can\'t end the script', () => {
    expect(jsonLdScript({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });
});

describe('website search parameters (Unit 10.2)', () => {
  it('fills the form with tonight for two until a search is sent', () => {
    expect(readSiteSearch({}, '2027-01-05')).toEqual({
      values: { arrival: '2027-01-05', departure: '2027-01-06', adults: 2, children: 0 },
      search: null,
      submitted: false,
    });
  });

  it('runs a valid search and keeps what was sent', () => {
    const read = readSiteSearch({ arrival: '2027-02-01', departure: '2027-02-04', adults: '3', children: '1' }, '2027-01-05');

    expect(read.search).toEqual({ arrival: '2027-02-01', departure: '2027-02-04', adults: 3, children: 1 });
    expect(read.values).toEqual({ arrival: '2027-02-01', departure: '2027-02-04', adults: 3, children: 1 });
  });

  it('refuses a stay that isn\'t one, keeping the dates in the form', () => {
    const backwards = readSiteSearch({ arrival: '2027-02-04', departure: '2027-02-01', adults: '2', children: '0' }, '2027-01-05');

    expect(backwards).toMatchObject({ submitted: true, search: null, values: { arrival: '2027-02-04', departure: '2027-02-01' } });
    expect(readSiteSearch({ arrival: 'soon', adults: '99' }, '2027-01-05')).toMatchObject({ submitted: true, search: null, values: { arrival: '2027-01-05', departure: '2027-01-06', adults: 2 } });
    expect(readSiteSearch({ arrival: '2027-02-01', departure: '2027-04-01' }, '2027-01-05').search).toBeNull();
  });
});
