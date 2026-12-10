import type { OrderMenu, StayOrderView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { RoomServiceButton, RoomServicePanel, RoomServiceProvider } from './RoomService';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const RES = '00000000-0000-4000-8000-0000000000b1';
const MOMO = '00000000-0000-4000-8000-0000000000a1';
const TEA = '00000000-0000-4000-8000-0000000000a2';
const base = { nameNe: null, description: '', descriptionNe: null, avgPrepMinutes: 10, isVeg: false };
const menu: OrderMenu = {
  categories: [{ id: 'c1', name: 'Mains', nameNe: null }, { id: 'c2', name: 'Drinks', nameNe: null }],
  items: [
    { ...base, id: MOMO, categoryId: 'c1', name: 'Chicken momo', chargeCodeId: 'f', priceMinor: '45000' },
    { ...base, id: TEA, categoryId: 'c2', name: 'Masala tea', chargeCodeId: 'b', priceMinor: '12000', isVeg: true },
  ],
};
const stay = { reservationId: RES, roomNumber: '204', guestName: 'Asha Gurung' };

function renderOrdering(place = vi.fn().mockResolvedValue({ ok: true, data: { id: 'o1', kotNo: 7 } })) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RoomServiceProvider property={property} currency="NPR" menu={menu} place={place}>
        <RoomServiceButton stay={stay} />
      </RoomServiceProvider>
    </NextIntlClientProvider>,
  );
  return place;
}

describe('room service ordering (Unit 5.4)', () => {
  it('builds an order with quantities and notes, shows the subtotal, and sends it once', async () => {
    const place = renderOrdering();

    await page.getByRole('button', { name: 'Room service for room 204' }).click();

    await expect.element(page.getByRole('heading', { name: 'Room service · Room 204' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Send to kitchen' })).toBeDisabled();

    await page.getByRole('button', { name: 'Add Chicken momo' }).click();
    await page.getByRole('button', { name: 'One more Chicken momo' }).click();
    await page.getByLabelText('Note for the kitchen about Chicken momo').fill('Extra achar');
    await page.getByRole('button', { name: 'Add Masala tea' }).click();
    await page.getByLabelText('Order note').fill('Knock softly');

    await expect.element(page.getByText('3 items')).toBeVisible();
    await expect.element(page.getByText('NPR 1,020.00')).toBeVisible();

    await page.getByRole('button', { name: 'Send to kitchen' }).click();

    expect(place).toHaveBeenCalledOnce();
    expect(place).toHaveBeenCalledWith(expect.objectContaining({
      ...property,
      idempotencyKey: expect.any(String),
      input: { reservationId: RES, note: 'Knock softly', items: [{ menuItemId: MOMO, quantity: 2, note: 'Extra achar' }, { menuItemId: TEA, quantity: 1, note: '' }] },
    }));
    await expect.element(page.getByRole('status')).toHaveTextContent('KOT 7 for room 204 is with the kitchen.');
  });

  it('finds dishes as you type, and removes a dish at zero', async () => {
    renderOrdering();
    await page.getByRole('button', { name: 'Room service for room 204' }).click();

    await userEvent.keyboard('tea');

    await expect.element(page.getByText('Chicken momo')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Add Masala tea' }).click();
    await page.getByRole('button', { name: 'One fewer Masala tea' }).click();

    await expect.element(page.getByRole('button', { name: 'Add Masala tea' })).toBeVisible();
    await expect.element(page.getByText('No items yet')).toBeVisible();
  });

  it('marks dishes that sold out meanwhile and keeps the sheet open', async () => {
    const place = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { items: ['unavailable'], unavailable: [MOMO] } } });
    renderOrdering(place);
    await page.getByRole('button', { name: 'Room service for room 204' }).click();
    await page.getByRole('button', { name: 'Add Chicken momo' }).click();
    await page.getByRole('button', { name: 'Send to kitchen' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Sold out since you opened this: Chicken momo. Remove them and send again.');
    await expect.element(page.getByText('Sold out', { exact: true })).toBeVisible();
  });

  it('lists a stay\'s orders with ticket, status, lines and total', async () => {
    const orders: StayOrderView[] = [
      { id: 'o2', kotNo: 8, businessDate: '2026-12-07', status: 'preparing', source: 'guest_qr', placedAt: '2026-12-07T08:00:00Z', note: '', cancelReason: null, items: [{ name: 'Masala tea', quantity: 2, unitPriceMinor: '12000', note: '' }], totalMinor: '24000' },
      { id: 'o1', kotNo: 3, businessDate: '2026-12-07', status: 'cancelled', source: 'staff', placedAt: '2026-12-07T07:00:00Z', note: 'Knock softly', cancelReason: 'Guest changed mind', items: [{ name: 'Chicken momo', quantity: 1, unitPriceMinor: '45000', note: '' }], totalMinor: '45000' },
    ];
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <RoomServicePanel stay={stay} orders={orders} currency="NPR" canOrder={false} />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByRole('listitem').first()).toHaveTextContent('KOT 8PreparingOrdered by the guestNPR 240.002 × Masala tea');
    await expect.element(page.getByRole('listitem').last()).toHaveTextContent('Cancelled: Guest changed mind');
    await expect.element(page.getByRole('button', { name: /Room service/ })).not.toBeInTheDocument();
  });
});
