import type { GuestMenu as GuestMenuData, StayOrderView } from '../queries';
import type { GuestAction } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import { GuestMenu } from './GuestMenu';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  Link: ({ href, locale, ...rest }: { href: string; locale: string } & Record<string, unknown>) => <a href={`/${locale}${href}`} {...rest} />,
}));

const TOKEN = 'a'.repeat(43);
const MOMO = '00000000-0000-4000-8000-0000000000a1';
const taxes = [{ name: 'Service charge', rateBps: 1000, inclusive: false, order: 1 }, { name: 'VAT', rateBps: 1300, inclusive: false, order: 2 }];
const menu: GuestMenuData = {
  propertyName: 'Lakeside Pokhara',
  roomNumber: '204',
  currency: 'NPR',
  categories: [{ id: 'c1', name: 'Mains', nameNe: null }],
  items: [{ id: MOMO, categoryId: 'c1', name: 'Chicken momo', nameNe: null, description: '', descriptionNe: null, chargeCodeId: 'food', priceMinor: '45000', avgPrepMinutes: 20, isVeg: false }],
  taxes: { food: taxes },
};
const ok = (data: unknown) => vi.fn<GuestAction>().mockResolvedValue({ ok: true, data });

function renderGuest(ordering: { verified: boolean; orders?: StayOrderView[]; verify?: GuestAction; place?: GuestAction; cancel?: GuestAction }) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <GuestMenu
        menu={menu}
        token={TOKEN}
        locale="en"
        ordering={{ verified: ordering.verified, orders: ordering.orders ?? [], actions: { verify: ordering.verify ?? ok({}), place: ordering.place ?? ok({}), cancel: ordering.cancel ?? ok({}) } }}
      />
    </NextIntlClientProvider>,
  );
}

describe('guest ordering (Unit 5.5)', () => {
  it('asks for the last name before ordering, and explains a wrong name and a lockout', async () => {
    const verify = vi.fn<GuestAction>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { lastName: ['mismatch'] } } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'RATE_LIMITED', message: 'x', fieldErrors: { retryAfter: ['700'] } } })
      .mockResolvedValueOnce({ ok: true, data: { verified: true } });
    renderGuest({ verified: false, verify });

    await expect.element(page.getByRole('button', { name: 'Add Chicken momo' })).not.toBeInTheDocument();

    await page.getByLabelText('Last name').fill('Sharma');
    await page.getByRole('button', { name: 'Continue' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('That name doesn\'t match this room\'s booking.');
    expect(verify).toHaveBeenCalledWith({ token: TOKEN, input: { lastName: 'Sharma' } });

    await page.getByRole('button', { name: 'Continue' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Too many tries. Please try again in 12 min');

    await page.getByRole('button', { name: 'Continue' }).click();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('builds an order with notes, estimates service charge and VAT, and places it once', async () => {
    const place = ok({ id: 'o1', kotNo: 7 });
    renderGuest({ verified: true, place });

    await page.getByRole('button', { name: 'Add Chicken momo' }).click();
    await page.getByRole('button', { name: 'One more Chicken momo' }).click();
    await page.getByLabelText('Note for the kitchen about Chicken momo').fill('Less spicy');

    // 900.00 + service charge 90.00 + VAT 13% of 990.00 (128.70)
    await expect.element(page.getByText('2 × Chicken momo')).toBeVisible();
    await expect.element(page.getByRole('definition').filter({ hasText: '218.70' })).toBeVisible();
    await expect.element(page.getByRole('definition').filter({ hasText: '1,118.70' })).toBeVisible();

    await page.getByLabelText('Note for the order').fill('Knock softly');
    await page.getByRole('button', { name: 'Place order' }).click();

    expect(place).toHaveBeenCalledOnce();
    expect(place).toHaveBeenCalledWith({ token: TOKEN, idempotencyKey: expect.any(String), input: { note: 'Knock softly', items: [{ menuItemId: MOMO, quantity: 2, note: 'Less spicy' }] } });
    await expect.element(page.getByRole('status')).toHaveTextContent('Order KOT 7 is with the kitchen.');
    await expect.element(page.getByRole('button', { name: 'Place order' })).not.toBeInTheDocument();
  });

  it('marks a dish that sold out meanwhile', async () => {
    const place = vi.fn<GuestAction>().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { items: ['unavailable'], unavailable: [MOMO] } } });
    renderGuest({ verified: true, place });
    await page.getByRole('button', { name: 'Add Chicken momo' }).click();
    await page.getByRole('button', { name: 'Place order' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Just sold out: Chicken momo.');
    await expect.element(page.getByText('Sold out', { exact: true })).toBeVisible();
  });

  it('shows the stay\'s orders and cancels one still waiting after a confirmation', async () => {
    const cancel = ok({ id: 'o2' });
    const line = { name: 'Chicken momo', quantity: 1, unitPriceMinor: '45000', note: '' };
    const base = { businessDate: '2026-12-07', source: 'guest_qr' as const, placedAt: '', note: '', cancelReason: null, items: [line], totalMinor: '45000' };
    renderGuest({ verified: true, cancel, orders: [{ ...base, id: 'o2', kotNo: 8, status: 'placed' }, { ...base, id: 'o1', kotNo: 3, status: 'ready' }] });

    await expect.element(page.getByRole('listitem').filter({ hasText: 'KOT 3' })).toHaveTextContent('KOT 3Ready, on its way');
    await expect.element(page.getByRole('button', { name: 'Cancel order KOT 3' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Cancel order KOT 8' }).click();
    await page.getByRole('button', { name: 'Yes, cancel' }).click();

    expect(cancel).toHaveBeenCalledWith({ token: TOKEN, input: { orderId: 'o2' } });
  });
});
