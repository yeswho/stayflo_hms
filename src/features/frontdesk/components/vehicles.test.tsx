import type { FrontDeskBoard as Board, BoardStay } from '../queries';
import type { RoomOption } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FrontDeskBoard } from './FrontDeskBoard';
import { VehiclesSheet } from './VehiclesSheet';

// Vehicle details on the front desk (Unit 14.1, FR-26.1): plates on the rows, a search by plate, the
// in-house filter, the check-in sheet's vehicles, and the printed list for the security desk.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const TODAY = '2026-12-07';
const stay = (n: number, extra: Partial<BoardStay>): BoardStay => ({
  id: ID(n),
  version: 1,
  confirmationNo: `POK-10000${n}`,
  status: 'checked_in',
  arrival: '2026-12-05',
  departure: '2026-12-09',
  adults: 2,
  children: 0,
  roomTypeId: ID(8),
  roomTypeCode: 'DLX',
  guest: { id: ID(7), name: `Guest ${n}`, nationality: 'NP', vip: false },
  room: { number: `20${n}`, hkStatus: 'clean', outOfService: false },
  vehicles: [],
  ...extra,
});
const arriving = stay(1, { status: 'confirmed', arrival: TODAY, room: { number: '101', hkStatus: 'clean', outOfService: false }, guest: { id: ID(7), name: 'Asha Gurung', nationality: 'NP', vip: false }, vehicles: [{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }] });
const board: Board = {
  arrivals: [arriving],
  departures: [],
  inHouse: [
    stay(2, { guest: { id: ID(7), name: 'Bikash Rai', nationality: 'NP', vip: false }, vehicles: [{ plate: 'बा २ प १२३४', kind: 'motorbike', note: null }] }),
    stay(3, { guest: { id: ID(7), name: 'Chandra Thapa', nationality: 'NP', vip: false } }),
  ],
  rooms: { total: 3, hk: { clean: { vacant: 1, occupied: 2 }, inspected: { vacant: 0, occupied: 0 }, dirty: { vacant: 0, occupied: 0 }, pickup: { vacant: 0, occupied: 0 } }, outOfOrder: 0, outOfService: 0 },
};
const rooms: RoomOption[] = [{ id: ID(1), number: '101', floor: '1', hkStatus: 'clean', state: 'current', outOfService: false, holders: [] }];

async function renderBoard() {
  const actions = {
    checkIn: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(1), version: 2, roomNumber: '101' } }),
    checkOut: vi.fn(),
    autoAssign: vi.fn(),
    lookupRooms: vi.fn().mockResolvedValue(rooms),
  };
  await render(wrap(
    <FrontDeskBoard
      board={board}
      property={{ propertySlug: 'pokhara', propertyId: ID(9) }}
      businessDate={TODAY}
      calendar="nepal"
      can={{ checkIn: true, checkOut: true, assign: true, overrideRoom: false, pii: false, settleWithBalance: false }}
      actions={actions}
      requestUpload={null}
      savedScans={null}
    />,
  ));
  return actions;
}

describe('vehicles on the front desk (Unit 14.1)', () => {
  it('finds a guest by part of a plate, typed in either script, and says when nobody has it', async () => {
    await renderBoard();
    const search = page.getByRole('searchbox', { name: 'Find a guest by number plate' });

    await search.fill('12');

    await expect.element(page.getByText('Type at least 3 characters of the plate.')).toBeInTheDocument();

    await search.fill('1234');

    // The arrival's car and the in-house guest's Devanagari plate both match
    await expect.element(page.getByText('2 guests')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Asha Gurung' }).first()).toBeInTheDocument();
    await expect.element(page.getByText('Room 202')).toBeInTheDocument();

    await search.fill('ba-2-pa');

    await expect.element(page.getByText('1 guest', { exact: true })).toBeInTheDocument();

    await search.fill('9999');

    await expect.element(page.getByText('No guest here has that plate.')).toBeInTheDocument();
  });

  it('shows plates on the rows, filters the house to stays with vehicles and links the printed list', async () => {
    await renderBoard();
    const house = page.getByRole('table', { name: 'In house' });

    await expect.element(house.getByRole('row')).toHaveLength(3);
    await expect.element(house.getByText('बा २ प १२३४')).toBeInTheDocument();

    await page.getByRole('checkbox', { name: 'With vehicles' }).click();

    await expect.element(house.getByRole('row')).toHaveLength(2);
    await expect.element(house.getByText('Chandra Thapa')).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Print vehicles' })).toHaveAttribute('href', '/dashboard/pokhara/vehicles');
  });

  it('checks in with the vehicles on file, and sends what the sheet shows', async () => {
    const actions = await renderBoard();
    await page.getByRole('button', { name: 'Check in Asha Gurung' }).click();

    await expect.element(page.getByRole('textbox', { name: 'Number plate' })).toHaveValue('BA 2 PA 1234');

    await page.getByRole('button', { name: 'Add another' }).click();
    await page.getByRole('textbox', { name: 'Number plate' }).nth(1).fill('GA 1 KHA 55');
    await page.getByRole('combobox', { name: 'Type' }).nth(1).selectOptions('Motorbike');
    await page.getByRole('button', { name: /^Check in to/ }).click();

    await vi.waitFor(() => expect(actions.checkIn).toHaveBeenCalled());

    expect(actions.checkIn.mock.calls[0]![0].input.vehicles).toEqual([
      { plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' },
      { plate: 'GA 1 KHA 55', kind: 'motorbike', note: null },
    ]);
  });

  it('asks for the plate of an empty row instead of sending it', async () => {
    const actions = await renderBoard();
    await page.getByRole('button', { name: 'Check in Asha Gurung' }).click();
    await page.getByRole('button', { name: 'Add another' }).click();
    await page.getByRole('button', { name: /^Check in to/ }).click();

    await expect.element(page.getByText(/Type the number plate/)).toBeInTheDocument();

    expect(actions.checkIn).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Remove vehicle 2' }).click();
    await userEvent.keyboard('{Escape}');
  });

  it('prints one row per vehicle, by plate, with the guest, room and departure', async () => {
    await render(wrap(<VehiclesSheet hotel="Pokhara Lakeside" businessDate={TODAY} calendar="gregorian" stays={[board.inHouse[0]!, { ...arriving, status: 'checked_in', vehicles: [...arriving.vehicles, { plate: 'GA 1 KHA 55', kind: 'van', note: null }] }]} />));
    const table = page.getByRole('table', { name: 'Vehicles in house' });

    await expect.element(table.getByRole('row')).toHaveLength(4);
    await expect.element(page.getByText('3 vehicles')).toBeInTheDocument();
    await expect.element(table.getByRole('row').nth(1)).toHaveTextContent(/BA 2 PA 1234.*Car.*Silver Swift.*Asha Gurung.*101/);
  });

  it('says so when no guest in the house has a vehicle on file', async () => {
    await render(wrap(<VehiclesSheet hotel="Pokhara Lakeside" businessDate={TODAY} calendar="gregorian" stays={[board.inHouse[1]!]} />));

    await expect.element(page.getByText('No guest in the house has a vehicle on file.')).toBeInTheDocument();
  });
});
