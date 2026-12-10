import type { GuestMenu as GuestMenuData, RoomQrView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { GuestMenu, GuestMenuUnavailable } from './GuestMenu';
import { RoomQrSheet } from './RoomQrSheet';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: ({ href, locale, ...rest }: { href: string; locale: string } & Record<string, unknown>) => <a href={`/${locale}${href}`} {...rest} />,
}));

const TOKEN = 'a'.repeat(43);
const sc = { name: 'Service charge', rateBps: 1000, inclusive: false, order: 1 };
const vat = { name: 'VAT', rateBps: 1300, inclusive: false, order: 2 };
const menu: GuestMenuData = {
  propertyName: 'Lakeside Pokhara',
  roomNumber: '204',
  currency: 'NPR',
  categories: [{ id: 'c1', name: 'Mains', nameNe: 'मुख्य परिकार' }, { id: 'c2', name: 'Drinks', nameNe: null }],
  items: [
    { id: 'i1', categoryId: 'c1', name: 'Chicken momo', nameNe: 'कुखुराको मःम', description: 'Ten pieces, tomato achar', descriptionNe: null, chargeCodeId: 'food', priceMinor: '45000', avgPrepMinutes: 20, isVeg: false },
    { id: 'i2', categoryId: 'c2', name: 'Masala tea', nameNe: null, description: '', descriptionNe: null, chargeCodeId: 'bev', priceMinor: '12050', avgPrepMinutes: 5, isVeg: true },
  ],
  taxes: { food: [sc, vat], bev: [sc, vat] },
};

function renderMenu(locale: 'en' | 'ne', data: GuestMenuData = menu) {
  render(
    <NextIntlClientProvider locale={locale} messages={locale === 'ne' ? ne : en}>
      <GuestMenu menu={data} token={TOKEN} locale={locale} ordering={{ verified: false, orders: [], actions: { verify: vi.fn(), place: vi.fn(), cancel: vi.fn() } }} />
    </NextIntlClientProvider>,
  );
}

describe('GuestMenu (Unit 5.3)', () => {
  it('shows the room, one tax note, the dishes by category and a link to Nepali, on a phone', async () => {
    await page.viewport(390, 844);
    renderMenu('en');

    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Room service');
    await expect.element(page.getByText('Room 204')).toBeVisible();
    await expect.element(page.getByText('Added to prices: Service charge 10% and VAT 13%.')).toBeVisible();
    await expect.element(page.getByRole('navigation', { name: 'Menu sections' }).getByRole('link', { name: 'Drinks' })).toHaveAttribute('href', '#c-c2');
    await expect.element(page.getByRole('listitem').filter({ hasText: 'Chicken momo' })).toHaveTextContent('Chicken momoTen pieces, tomato acharAbout 20 minNPR 450.00');
    await expect.element(page.getByRole('listitem').filter({ hasText: 'Masala tea' })).toHaveTextContent('Masala teaVegAbout 5 minNPR 120.50');
    await expect.element(page.getByRole('link', { name: 'नेपाली' })).toHaveAttribute('href', `/ne/r/${TOKEN}`);
  });

  it('reads in Nepali where the hotel gave Nepali names, with Devanagari digits', async () => {
    await page.viewport(390, 844);
    renderMenu('ne');

    await expect.element(page.getByRole('heading', { name: 'मुख्य परिकार' })).toBeVisible();
    await expect.element(page.getByRole('listitem').filter({ hasText: 'कुखुराको मःम' })).toHaveTextContent('रु. ४५०.००');
    await expect.element(page.getByText('करिब २० मिनेट')).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Drinks' })).toBeVisible();
    await expect.element(page.getByText('मूल्यमा थपिने: Service charge १०% र VAT १३%।')).toBeVisible();
  });

  it('names the categories when their taxes differ', async () => {
    renderMenu('en', { ...menu, taxes: { food: [sc, vat], bev: [{ ...vat, inclusive: true }] } });

    await expect.element(page.getByText('Mains: Added to prices: Service charge 10% and VAT 13%.')).toBeVisible();
    await expect.element(page.getByText('Drinks: Included in prices: VAT 13%.')).toBeVisible();
  });

  it('says the same thing for every reason ordering is unavailable, and when the menu is empty', async () => {
    render(
      <NextIntlClientProvider locale="en" messages={en}>
        <GuestMenuUnavailable />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByRole('heading', { name: 'Ordering isn\'t available for this room' })).toBeVisible();
  });
});

const rooms: RoomQrView[] = [
  { roomId: 'r1', number: '101', floor: '1', roomTypeName: 'Deluxe', token: 'b'.repeat(43), rotatedAt: null },
  { roomId: 'r2', number: '102', floor: '1', roomTypeName: 'Deluxe', token: 'c'.repeat(43), rotatedAt: null },
];

function renderSheet(rotate = vi.fn().mockResolvedValue({ ok: true, data: { roomId: 'r1' } }), list = rooms) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <RoomQrSheet
        property={{ propertySlug: 'pokhara', propertyId: 'p1' }}
        propertyName="Lakeside Pokhara"
        rooms={list}
        menuUrlBase="https://app.example/r/"
        scanLine={{ en: en.RoomQrPage.scan_line, ne: ne.RoomQrPage.scan_line }}
        rotate={rotate}
        onChanged={onChanged}
      />
    </NextIntlClientProvider>,
  );
  return { rotate, onChanged };
}

describe('RoomQrSheet (Unit 5.3)', () => {
  it('shows one card per room with its code and the bilingual scan line, and prints them all', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    renderSheet();

    await expect.element(page.getByRole('img', { name: 'QR code for room 101' })).toBeVisible();
    await expect.element(page.getByRole('article').first()).toHaveTextContent('Lakeside Pokhara101DeluxeScan for the room-service menuरुम-सर्भिस मेनुका लागि स्क्यान गर्नुहोस्');

    await page.getByRole('button', { name: 'Print all' }).click();

    expect(print).toHaveBeenCalledOnce();
  });

  it('replaces a code only after confirming, then says to reprint', async () => {
    const { rotate, onChanged } = renderSheet();

    await page.getByRole('button', { name: 'Give room 101 a new code' }).click();

    expect(rotate).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Replace code' }).click();

    expect(rotate).toHaveBeenCalledWith({ propertySlug: 'pokhara', propertyId: 'p1', input: { roomId: 'r1' } });
    await expect.element(page.getByRole('status')).toHaveTextContent('Room 101 has a new code. Print it and replace the card in the room.');
    expect(onChanged).toHaveBeenCalled();
  });

  it('teaches where codes come from when there are no rooms', async () => {
    renderSheet(undefined, []);

    await expect.element(page.getByText('Add rooms under Rooms. Each new room gets its code automatically.')).toBeVisible();
  });
});
