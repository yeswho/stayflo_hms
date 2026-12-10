import type { KitchenTicket } from '../queries';
import type { KitchenActions } from './KitchenBoard';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import en from '@/locales/en.json';
import { KitchenBoard } from './KitchenBoard';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const NOW = '2026-12-07T08:30:00.000Z';
const minutesAgo = (m: number) => new Date(Date.parse(NOW) - m * 60_000).toISOString();
const ticket = (id: string, kotNo: number, status: KitchenTicket['status'], placed: number, extra: Partial<KitchenTicket> = {}): KitchenTicket => ({
  id,
  kotNo,
  businessDate: '2026-12-07',
  status,
  source: 'staff',
  roomNumber: '204',
  guestName: 'Asha Gurung',
  note: '',
  placedAt: minutesAgo(placed),
  readyAt: null,
  estimateMinutes: 20,
  items: [{ name: 'Chicken momo', quantity: 2, note: 'Extra achar' }],
  ...extra,
});
const tickets = [
  ticket('a', 7, 'placed', 3, { source: 'guest_qr', note: 'Knock softly' }),
  ticket('b', 5, 'preparing', 30, { roomNumber: '310' }),
  ticket('c', 2, 'ready', 40),
];
const ok = () => vi.fn().mockResolvedValue({ ok: true, data: {} });

async function board(props: { tickets?: KitchenTicket[]; can?: { prepare: boolean; cancel: boolean }; actions?: Partial<KitchenActions> } = {}) {
  const actions = { start: ok(), ready: ok(), cancel: ok(), ...props.actions };
  const ui = (list: KitchenTicket[]) => (
    <NextIntlClientProvider locale="en" messages={en}>
      <KitchenBoard property={property} board={{ now: NOW, tickets: list }} can={props.can ?? { prepare: true, cancel: true }} actions={actions} />
    </NextIntlClientProvider>
  );
  const screen = await render(ui(props.tickets ?? tickets));
  return { actions, rerender: (list: KitchenTicket[]) => screen.rerender(ui(list)) };
}

describe('kitchen display (Unit 5.6)', () => {
  it('shows tickets in their lanes with room, guest, lines, notes and time against the estimate', async () => {
    await board();

    await expect.element(page.getByRole('region', { name: 'New 1' })).toHaveTextContent('KOT 7·Room 2043 min of 20Asha GurungGuest QR2 × Chicken momoExtra acharOrder note: Knock softlyStartCancel KOT 7');

    const late = page.getByRole('region', { name: 'Preparing 1' }).getByRole('article');

    await expect.element(late).toHaveTextContent('30 min of 20Past its estimate');
    await expect.element(late).toHaveClass(/border-overdue/);
    await expect.element(page.getByRole('region', { name: 'Ready for pickup 1' })).toHaveTextContent('Waiting for the waiter');
  });

  it('moves tickets on with the buttons and the keyboard, and cancels with a reason', async () => {
    const { actions } = await board();

    await page.getByRole('button', { name: 'Start' }).click();

    expect(actions.start).toHaveBeenCalledWith({ ...property, idempotencyKey: expect.any(String), input: { orderId: 'a' } });

    (document.querySelector('[data-ticket="a"]') as HTMLElement).focus();
    await userEvent.keyboard('{ArrowRight}');

    expect(document.activeElement?.getAttribute('data-ticket')).toBe('b');

    await userEvent.keyboard('{Enter}');
    await vi.waitFor(() => expect(actions.ready).toHaveBeenCalledWith(expect.objectContaining({ input: { orderId: 'b' } })));

    await userEvent.keyboard('c');
    const reason = page.getByLabelText('Why cancel KOT 5?');

    await expect.element(reason).toHaveFocus();
    await expect.element(page.getByRole('button', { name: 'Cancel order' })).toBeDisabled();

    await reason.fill('Out of chicken');
    await page.getByRole('button', { name: 'Cancel order' }).click();

    expect(actions.cancel).toHaveBeenCalledWith(expect.objectContaining({ input: { orderId: 'b', reason: 'Out of chicken' } }));
  });

  it('says so when someone else moved the ticket first', async () => {
    await board({ actions: { start: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { status: ['preparing'] } } }) } });

    await page.getByRole('button', { name: 'Start' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('KOT 7 was already moved on.');
    expect(refresh).toHaveBeenCalled();
  });

  it('marks a new ticket and counts it in the tab title until someone touches the board', async () => {
    document.title = 'Kitchen';
    const { rerender } = await board();

    await rerender([...tickets, ticket('d', 8, 'placed', 0, { roomNumber: '101' })]);

    const fresh = page.getByRole('article').filter({ hasText: 'KOT 8' });

    await expect.element(fresh).toHaveTextContent('New');

    await vi.waitFor(() => expect(document.title).toBe('(1) Kitchen'));

    await page.getByRole('heading', { name: 'New 2' }).click();

    await expect.element(fresh).not.toHaveTextContent('New2 ×');

    await vi.waitFor(() => expect(document.title).toBe('Kitchen'));
  });

  it('is read-only for staff who can only watch', async () => {
    await board({ can: { prepare: false, cancel: false } });

    await expect.element(page.getByRole('region', { name: 'New 1' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument();
  });
});
