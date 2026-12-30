import type { FrontDeskBoard as Board, BoardStay } from '../queries';
import type { RoomOption } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FrontDeskBoard } from './FrontDeskBoard';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const TODAY = '2026-12-07';
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const stay = (n: number, extra: Partial<BoardStay>): BoardStay => ({
  id: ID(n),
  version: 1,
  confirmationNo: `POK-10000${n}`,
  status: 'confirmed',
  arrival: TODAY,
  departure: '2026-12-09',
  adults: 2,
  children: 0,
  roomTypeId: ID(8),
  roomTypeCode: 'DLX',
  guest: { id: ID(7), name: `Guest ${n}`, nationality: 'NP', vip: false },
  room: null,
  vehicles: [],
  ...extra,
});
const board: Board = {
  arrivals: [
    stay(1, { room: { number: '101', hkStatus: 'dirty', outOfService: false }, guest: { id: ID(7), name: 'Asha Gurung', nationality: 'NP', vip: true } }),
    stay(2, {}),
    stay(3, { status: 'checked_in', room: { number: '103', hkStatus: 'inspected', outOfService: false } }),
  ],
  departures: [
    stay(4, { status: 'checked_in', arrival: '2026-12-05', departure: TODAY, room: { number: '104', hkStatus: 'dirty', outOfService: false }, guest: { id: ID(7), name: 'Bikash Rai', nationality: 'NP', vip: false } }),
    stay(5, { status: 'checked_out', arrival: '2026-12-05', departure: TODAY, room: { number: '105', hkStatus: 'dirty', outOfService: false } }),
  ],
  inHouse: [],
  rooms: { total: 6, hk: { clean: { vacant: 1, occupied: 0 }, inspected: { vacant: 0, occupied: 1 }, dirty: { vacant: 1, occupied: 2 }, pickup: { vacant: 0, occupied: 0 } }, outOfOrder: 1, outOfService: 0 },
};
const rooms: RoomOption[] = [
  { id: ID(1), number: '102', floor: '1', hkStatus: 'clean', state: 'free', outOfService: false, holders: [] },
];

async function renderBoard(can: object = {}) {
  const actions = {
    checkIn: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(2), version: 2, roomNumber: '102' } }),
    checkOut: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 2, early: false } }),
    autoAssign: vi.fn().mockResolvedValue({ ok: true, data: { assigned: 1, unassigned: [] } }),
    lookupRooms: vi.fn().mockResolvedValue(rooms),
  };
  await render(wrap(
    <FrontDeskBoard
      board={board}
      property={property}
      businessDate={TODAY}
      calendar="nepal"
      can={{ checkIn: true, checkOut: true, assign: true, overrideRoom: false, pii: false, settleWithBalance: false, ...can }}
      actions={actions}
      requestUpload={null}
      savedScans={null}
    />,
  ));
  return actions;
}

describe('FrontDeskBoard (Unit 2.8)', () => {
  it('lists the day with each stay\'s next step, and the rooms by status', async () => {
    await renderBoard();
    const arrivals = page.getByRole('table', { name: 'Arrivals' });

    await expect.element(arrivals.getByRole('row')).toHaveLength(4);
    // A dirty assigned room is flagged; an unassigned stay says so; a guest already in has no button
    await expect.element(arrivals.getByRole('row', { name: /Asha Gurung/ })).toHaveTextContent(/101\s*Dirty/);
    await expect.element(arrivals.getByRole('row', { name: /Asha Gurung/ })).toHaveTextContent('VIP');
    await expect.element(arrivals.getByRole('row', { name: /Guest 2/ })).toHaveTextContent('Not assigned');
    await expect.element(arrivals.getByRole('row', { name: /Guest 3/ })).toHaveTextContent('Checked in');
    await expect.element(arrivals.getByRole('row', { name: /Guest 3/ }).getByRole('button')).not.toBeInTheDocument();

    const departures = page.getByRole('table', { name: 'Departures' });

    await expect.element(departures.getByRole('button', { name: 'Check out Bikash Rai' })).toBeVisible();
    await expect.element(departures.getByRole('row', { name: /Guest 5/ })).toHaveTextContent('Checked out');
    await expect.element(page.getByText('No guests in house')).toBeVisible();

    const counts = page.getByRole('table', { name: /Rooms by housekeeping status/ });

    await expect.element(counts.getByRole('row', { name: /Dirty/ })).toHaveTextContent(/Dirty\s*1\s*2/);
    await expect.element(counts.getByRole('row', { name: /Total/ })).toHaveTextContent(/Total\s*2\s*3/);
    await expect.element(page.getByText('Out of order: 1 (not counted above). Out of service: 0.')).toBeVisible();
  });

  it('checks in from the board, loading the rooms of the stay\'s type', async () => {
    const actions = await renderBoard();
    await page.getByRole('button', { name: 'Check in Guest 2' }).click();

    expect(actions.lookupRooms).toHaveBeenCalledWith('pokhara', { reservationId: ID(2), roomTypeId: ID(8), departure: '2026-12-09' });

    await page.getByRole('radio', { name: /102/ }).click();
    await page.getByRole('button', { name: 'Check in to room 102' }).click();

    await vi.waitFor(() => expect(actions.checkIn).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ reservationId: ID(2), version: 1, roomId: ID(1) }) })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Checked in to room 102.');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('checks out a departure and auto-assigns the arrivals still without a room', async () => {
    const actions = await renderBoard();
    await page.getByRole('button', { name: 'Check out Bikash Rai' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();

    await vi.waitFor(() => expect(actions.checkOut).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(4), version: 1, settleWithBalance: false } })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Checked out.');

    await page.getByRole('button', { name: 'Assign 1 room' }).click();

    await vi.waitFor(() => expect(actions.autoAssign).toHaveBeenCalledWith(expect.objectContaining({ input: { date: TODAY } })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Assigned 1 room.');
  });

  it('shows the day without the buttons a role may not use', async () => {
    await renderBoard({ checkIn: false, checkOut: false, assign: false });

    await expect.element(page.getByRole('table', { name: 'Arrivals' })).toBeVisible();
    await expect.element(page.getByRole('button')).not.toBeInTheDocument();
  });
});
