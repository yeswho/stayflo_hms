import type { KitchenTicket } from '../queries';
import type { PropertyAction } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import { WaiterList } from './WaiterList';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const NOW = '2026-12-07T08:30:00.000Z';
const ago = (m: number) => new Date(Date.parse(NOW) - m * 60_000).toISOString();
const ticket = (id: string, kotNo: number, roomNumber: string, readyMinutesAgo: number): KitchenTicket => ({
  id,
  kotNo,
  businessDate: '2026-12-07',
  status: 'ready',
  source: 'staff',
  roomNumber,
  guestName: 'Asha Gurung',
  note: 'Knock softly',
  placedAt: ago(30),
  readyAt: ago(readyMinutesAgo),
  estimateMinutes: 20,
  items: [{ name: 'Chicken momo', quantity: 2, note: '' }],
});
const tickets = [ticket('a', 7, '204', 6), ticket('b', 9, '310', 1)];

async function list(props: { deliver?: ReturnType<typeof vi.fn>; canDeliver?: boolean; tickets?: KitchenTicket[] } = {}) {
  const deliver = props.deliver ?? vi.fn().mockResolvedValue({ ok: true, data: {} });
  const ui = (rows: KitchenTicket[]) => (
    <NextIntlClientProvider locale="en" messages={en}>
      <WaiterList property={property} board={{ now: NOW, tickets: rows }} canDeliver={props.canDeliver ?? true} deliver={deliver as unknown as PropertyAction} />
    </NextIntlClientProvider>
  );
  const screen = await render(ui(props.tickets ?? tickets));
  return { deliver, rerender: (rows: KitchenTicket[]) => screen.rerender(ui(rows)) };
}

describe('waiter screen (Unit 5.7)', () => {
  it('lists ready orders with room, ticket, waiting time and lines, and delivers one with a tap', async () => {
    await page.viewport(390, 844);
    const { deliver } = await list();

    await expect.element(page.getByRole('article', { name: 'Room 204' })).toHaveTextContent('Room 204KOT 7Asha GurungReady 6 min2 × Chicken momoOrder note: Knock softly');

    await page.getByRole('button', { name: 'Delivered to room 204' }).click();

    expect(deliver).toHaveBeenCalledWith({ ...property, idempotencyKey: expect.any(String), input: { orderId: 'a' } });
    await expect.element(page.getByRole('status')).toHaveTextContent('KOT 7 delivered and billed to room 204.');
    expect(refresh).toHaveBeenCalled();
  });

  it('explains a delivery refused during night audit, or already done by someone else', async () => {
    const deliver = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { businessDate: ['auditing'] } } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { status: ['delivered'] } } });
    await list({ deliver });

    await page.getByRole('button', { name: 'Delivered to room 204' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Night audit is running');

    await page.getByRole('button', { name: 'Delivered to room 204' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('KOT 7 was already marked delivered by someone else.');
  });

  it('marks a newly ready order and counts it in the title until touched', async () => {
    document.title = 'Waiter';
    const { rerender } = await list();

    await rerender([...tickets, ticket('c', 11, '105', 0)]);

    await expect.element(page.getByRole('article', { name: 'Room 105' })).toHaveTextContent('New');

    await vi.waitFor(() => expect(document.title).toBe('(1) Waiter'));
    await page.getByRole('heading', { name: /Ready for pickup/ }).click();
    await vi.waitFor(() => expect(document.title).toBe('Waiter'));
  });

  it('says when nothing is ready', async () => {
    await list({ tickets: [] });

    await expect.element(page.getByText('Nothing ready.')).toBeVisible();
  });

  it('hides the delivery button for staff who can only watch', async () => {
    await list({ canDeliver: false });

    await expect.element(page.getByRole('article', { name: 'Room 204' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: /^Delivered/ })).not.toBeInTheDocument();
  });
});
