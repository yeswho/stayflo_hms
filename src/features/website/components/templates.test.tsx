import type { SiteData } from '../site';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { emptyContent, upgradeContent, WEBSITE_TEMPLATES } from '../content';
import { SiteRenderer } from './SiteRenderer';
import '@/styles/global.css';

// The three website templates (Unit 10.1) render only from the content and the live property data: an empty
// draft is still a whole site, and every optional section leaves itself out when it has nothing to show.

const DLX = '00000000-0000-4000-8000-0000000000d1';
const HERO = '00000000-0000-4000-8000-0000000000a1';
const LAKE = '00000000-0000-4000-8000-0000000000a2';
const GONE = '00000000-0000-4000-8000-0000000000a3';

const base = (extra: Partial<SiteData> = {}): SiteData => ({
  template: 'classic',
  content: emptyContent(),
  language: 'en',
  property: { name: 'Fewa Lakeside', address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski' }, checkinTime: '14:00', checkoutTime: '12:00' },
  rooms: [{ id: DLX, name: 'Deluxe lake view', maxOccupancy: 3, description: { en: '', ne: '' }, image: null }],
  photos: {},
  brandColor: null,
  photoBase: '/site-preview/pokhara/photo',
  languageHrefs: { en: '/site-preview/pokhara', ne: '/ne/site-preview/pokhara' },
  searchHref: null,
  ...extra,
});

const full = (template: SiteData['template']): SiteData => base({
  template,
  brandColor: '#1d4ed8',
  content: upgradeContent({
    version: 1,
    hero: { headline: { en: 'Rooms on the lake', ne: 'तालछेउका कोठा' }, tagline: { en: 'Five minutes from the boats.' }, image: { mediaId: HERO, alt: { en: 'The lake at dawn' } } },
    about: { body: { en: 'A family house since 1998.' } },
    gallery: [{ mediaId: LAKE, alt: { en: 'Boats on Phewa' } }, { mediaId: GONE, alt: { en: 'Removed' } }],
    amenities: ['wifi', 'mountain_view'],
    policies: { pets: { en: 'Dogs on request.' } },
    contact: { phone: '+977 61 465300', email: 'stay@fewa.example' },
  }),
  photos: {
    [HERO]: { width: 2400, height: 1600, smallWidth: 1200, smallHeight: 800 },
    [LAKE]: { width: 1600, height: 1200, smallWidth: 1200, smallHeight: 900 },
  },
  rooms: [{ id: DLX, name: 'Deluxe lake view', maxOccupancy: 3, description: { en: 'Balcony over the water.', ne: '' }, image: { mediaId: LAKE, alt: { en: 'Deluxe room', ne: '' } } }],
});

const show = (data: SiteData) => render(
  <NextIntlClientProvider locale={data.language} messages={data.language === 'ne' ? ne : en}>
    <SiteRenderer data={data} />
  </NextIntlClientProvider>,
);

describe.each(WEBSITE_TEMPLATES)('the %s template', (template) => {
  it('makes a whole site from an empty draft: the hotel\'s name, its rooms, address and times', async () => {
    await show(base({ template }));

    await expect.element(page.getByRole('heading', { level: 1, name: 'Fewa Lakeside' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Deluxe lake view' })).toBeInTheDocument();
    await expect.element(page.getByText('Sleeps 3 guests')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: /Lakeside Road/ })).toHaveAttribute('href', expect.stringContaining('maps/search'));
    await expect.element(page.getByText('From 14:00')).toBeInTheDocument();
    await expect.element(page.getByText('Until 12:00')).toBeInTheDocument();
    // With no contact yet, the main action goes to the rooms
    await expect.element(page.getByRole('link', { name: 'See the rooms' }).first()).toHaveAttribute('href', '#rooms');
    // Nothing to show: no about, photos or amenities, no images, no empty frames
    await expect.element(page.getByRole('heading', { name: 'About the hotel' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('heading', { name: 'Photos' })).not.toBeInTheDocument();
    await expect.element(page.getByText('At the hotel')).not.toBeInTheDocument();
    expect(document.querySelectorAll('img')).toHaveLength(0);
    expect(document.querySelector(`[data-site-template="${template}"]`)).not.toBeNull();
  });

  it('shows every section the content fills, with sized photos and the contact as the main action', async () => {
    await show(full(template));

    await expect.element(page.getByRole('heading', { level: 1, name: 'Rooms on the lake' })).toBeVisible();
    await expect.element(page.getByText('A family house since 1998.')).toBeInTheDocument();
    await expect.element(page.getByText('Balcony over the water.')).toBeInTheDocument();
    await expect.element(page.getByText('Mountain views')).toBeInTheDocument();
    await expect.element(page.getByText('Dogs on request.')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Call to book' }).first()).toHaveAttribute('href', 'tel:+97761465300');
    await expect.element(page.getByRole('link', { name: 'Ask about this room' })).toHaveAttribute('href', 'mailto:stay@fewa.example?subject=Deluxe%20lake%20view');

    const hero = page.getByRole('img', { name: 'The lake at dawn' });

    await expect.element(hero).toHaveAttribute('src', `/site-preview/pokhara/photo/${HERO}/large`);
    await expect.element(hero).toHaveAttribute('srcset', `/site-preview/pokhara/photo/${HERO}/small 1200w, /site-preview/pokhara/photo/${HERO}/large 2400w`);
    await expect.element(hero).toHaveAttribute('width', '2400');
    await expect.element(hero).toHaveAttribute('loading', 'eager');
    // A photo gone from the library is left out, never an empty frame
    await expect.element(page.getByRole('img', { name: 'Removed' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('img', { name: 'Boats on Phewa' })).toHaveAttribute('loading', 'lazy');

    const root = document.querySelector<HTMLElement>('[data-site-template]')!;

    expect(root.style.getPropertyValue('--site-accent')).toBe('#1d4ed8');
  });

  it('speaks Nepali with the English text where the Nepali is missing, and links back to English', async () => {
    await show({ ...full(template), language: 'ne' });

    await expect.element(page.getByRole('heading', { level: 1, name: 'तालछेउका कोठा' })).toBeVisible();
    await expect.element(page.getByText('Five minutes from the boats.')).toBeInTheDocument();
    await expect.element(page.getByText('३ जनासम्म बस्न मिल्ने').or(page.getByText('3 जनासम्म बस्न मिल्ने'))).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'English' }).first()).toHaveAttribute('href', '/site-preview/pokhara');
    expect(document.querySelector('[data-site-template]')!.getAttribute('lang')).toBe('ne');
  });
});
