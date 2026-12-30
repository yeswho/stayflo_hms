import type { ReservationDetail, RoomChoice } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ReservationActions } from './ReservationActions';
import { ReservationView } from './ReservationView';
import { RoomBlocks } from './RoomBlocks';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const reservation: NonNullable<ReservationDetail> = {
  id: ID(4),
  confirmationNo: 'POK-100001',
  status: 'confirmed',
  arrival: '2026-12-07',
  departure: '2026-12-09',
  adults: 2,
  children: 0,
  source: 'phone',
  guarantee: 'card',
  specialRequests: 'Lake view',
  rateOverrideReason: 'Long-stay guest',
  bookedOn: '2026-12-06',
  guest: { id: ID(3), firstName: 'Asha', lastName: 'Gurung', phone: '+9779801234567', email: null, vip: true, nationality: 'NP' },
  roomType: { code: 'DLX', name: 'Deluxe' },
  ratePlan: { code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false },
  currency: 'NPR',
  nights: [{ night: '2026-12-07', amount: '9000.00', quoted: '10500.00' }, { night: '2026-12-08', amount: '9000.00', quoted: null }],
  total: '18000.00',
  version: 1,
  roomTypeId: ID(1),
  ratePlanId: ID(2),
  cancelReason: null,
  endedOn: null,
  fee: null,
  timezone: 'Asia/Kathmandu',
  rooms: [],
  group: null,
  vehicles: [],
  cancellation: { policy: { type: 'free_until', before: { value: 1, unit: 'days' } }, fee: '0.00', free: true, freeUntil: '2026-12-05T18:15:00.000Z', noShowFee: '9000.00' },
};

const choice = (id: number, number: string, extra: Partial<RoomChoice> = {}): RoomChoice =>
  ({ id: ID(id), number, floor: '1', hkStatus: 'clean', state: 'free', outOfService: false, holders: [], ...extra });

describe('RoomForm', () => {
  const renderRooms = async (extra: { reservation?: object; from?: string; assign?: (call: unknown) => Promise<unknown> } = {}) => {
    const tools = {
      choices: [choice(1, '101', { state: 'occupied', holders: ['POK-100004'] }), choice(2, '102', { hkStatus: 'inspected' }), choice(3, '103', { state: 'out_of_order' }), choice(5, '104', { outOfService: true })],
      from: extra.from ?? '2026-12-07',
      assign: (extra.assign ?? vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 2, changed: true, outOfService: false } })) as never,
      unassign: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 2 } }),
    };
    await render(wrap(
      <ReservationActions
        reservation={{ ...reservation, ...extra.reservation }}
        property={property}
        businessDate="2026-12-07"
        choices={{ roomTypes: [], ratePlans: [] }}
        can={{ modify: false, cancel: false, noShow: false, override: false }}
        actions={{ modify: vi.fn(), cancel: vi.fn(), noShow: vi.fn(), changeDeparture: vi.fn(), preview: vi.fn(), previewDeparture: vi.fn() }}
        rooms={tools}
      />,
    ));
    return tools;
  };

  it('lists the rooms of the type with what holds them, and assigns the chosen one', async () => {
    const tools = await renderRooms();
    await page.getByRole('button', { name: 'Assign room' }).click();

    await expect.element(page.getByRole('radio', { name: /101 Taken by POK-100004/ })).toBeDisabled();
    await expect.element(page.getByRole('radio', { name: /103 Out of order/ })).toBeDisabled();
    await expect.element(page.getByRole('radio', { name: /104 Clean Out of service/ })).toBeEnabled();
    await expect.element(page.getByRole('button', { name: 'Choose a room' })).toBeDisabled();

    await page.getByRole('radio', { name: /102 Inspected/ }).click();
    await page.getByRole('button', { name: 'Assign room 102' }).click();

    await vi.waitFor(() => expect(tools.assign).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(4), roomId: ID(2), from: null } })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 102 assigned.');
  });

  it('moves from a chosen night on, and explains a room taken in the meantime', async () => {
    const tools = await renderRooms({
      reservation: { rooms: [{ number: '101', start: '2026-12-07', end: '2026-12-09' }] },
      assign: vi.fn().mockResolvedValue({ ok: false, error: { code: 'ROOM_CONFLICT', message: 'x', fieldErrors: { roomId: ['occupied'], holders: ['POK-100007'] } } }),
    });
    await page.getByRole('button', { name: 'Change room' }).click();
    await page.getByLabelText('From the night of').selectOptions('2026-12-08');
    await page.getByRole('radio', { name: /102/ }).click();
    await page.getByRole('button', { name: 'Assign room 102' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('The room was taken (POK-100007)');
    expect(tools.assign).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(4), roomId: ID(2), from: '2026-12-08' } }));
  });
});

describe('the room on the reservation', () => {
  it('shows one room, or each room and its nights after a move', async () => {
    const screen = await render(wrap(<ReservationView reservation={{ ...reservation, rooms: [{ number: '101', start: '2026-12-07', end: '2026-12-09' }] }} calendar="nepal" />));

    await expect.element(page.getByRole('definition').filter({ hasText: /^101$/ })).toBeVisible();

    await screen.rerender(wrap(<ReservationView reservation={{ ...reservation, rooms: [{ number: '101', start: '2026-12-07', end: '2026-12-08' }] }} calendar="nepal" />));

    await expect.element(page.getByText('Some nights have no room yet.')).toBeVisible();
    await expect.element(page.getByText('7 Dec 2026 – 8 Dec 2026')).toBeVisible();
  });
});

describe('RoomBlocks', () => {
  const rooms = [{ id: ID(1), number: '101', roomTypeCode: 'DLX' }, { id: ID(2), number: '102', roomTypeCode: 'DLX' }];

  it('blocks a room, explaining an oversold room type', async () => {
    const createBlock = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { roomId: ['oversold'], nights: ['2026-12-07'] } } })
      .mockResolvedValueOnce({ ok: true, data: { id: ID(7) } });
    await render(wrap(<RoomBlocks property={property} blocks={[]} rooms={rooms} businessDate="2026-12-07" createBlock={createBlock} removeBlock={vi.fn()} blockWithTicket={null} />));

    await expect.element(page.getByText('No rooms are blocked.')).toBeVisible();

    await page.getByRole('button', { name: 'Block a room' }).click();
    await page.getByLabelText('Room', { exact: true }).selectOptions(ID(2));
    await page.getByLabelText('Back on').fill('2026-12-10');
    await page.getByRole('button', { name: 'Block room' }).click();

    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();

    await page.getByLabelText('Reason').fill('AC repair');
    await page.getByRole('button', { name: 'Block room' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent(/sold out on some of these nights/);
    expect(createBlock).toHaveBeenLastCalledWith(expect.objectContaining({ input: { roomId: ID(2), type: 'out_of_order', from: '2026-12-07', to: '2026-12-10', reason: 'AC repair' } }));

    await page.getByRole('radio', { name: /Out of service/ }).click();
    await page.getByRole('button', { name: 'Block room' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 102 blocked.');
  });

  it('lists blocks with their last night, and removes one', async () => {
    const removeBlock = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7) } });
    await render(wrap(
      <RoomBlocks
        property={property}
        blocks={[{ id: ID(7), roomNumber: '102', roomTypeCode: 'DLX', type: 'out_of_order', reason: 'AC repair', start: '2026-12-07', end: '2026-12-10' }]}
        rooms={rooms}
        businessDate="2026-12-07"
        createBlock={vi.fn()}
        removeBlock={removeBlock}
        blockWithTicket={null}
      />,
    ));

    await expect.element(page.getByRole('row', { name: /102/ })).toHaveTextContent('102DLXOut of order7 Dec 2026 – 9 Dec 2026AC repair');

    await page.getByRole('button', { name: 'Remove 102' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 102 is back in service from the business date.');
    expect(removeBlock).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(7) } }));
  });

  it('opens a maintenance ticket with an out-of-order block by default, and none for out of service', async () => {
    const createBlock = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7) } });
    const blockWithTicket = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(8), blockAssignmentId: ID(7) } });
    await render(wrap(<RoomBlocks property={property} blocks={[]} rooms={rooms} businessDate="2026-12-07" createBlock={createBlock} removeBlock={vi.fn()} blockWithTicket={blockWithTicket} />));
    await page.getByRole('button', { name: 'Block a room' }).click();

    await expect.element(page.getByRole('checkbox', { name: /Also open a maintenance ticket/ })).toBeChecked();

    await page.getByLabelText('Reason', { exact: true }).fill('AC repair');
    await page.getByLabelText('Priority').selectOptions('urgent');
    await page.getByRole('button', { name: 'Block room' }).click();

    await vi.waitFor(() => expect(blockWithTicket).toHaveBeenCalledWith(expect.objectContaining({ input: { roomId: ID(1), from: '2026-12-07', to: '2026-12-08', reason: 'AC repair', priority: 'urgent' } })));

    expect(createBlock).not.toHaveBeenCalled();

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 101 is out of order, with a maintenance ticket.');

    await page.getByRole('button', { name: 'Block a room' }).click();
    await page.getByRole('radio', { name: /Out of service/ }).click();

    await expect.element(page.getByRole('checkbox', { name: /Also open a maintenance ticket/ })).not.toBeInTheDocument();

    await page.getByLabelText('Reason').fill('Deep clean');
    await page.getByRole('button', { name: 'Block room' }).click();

    await vi.waitFor(() => expect(createBlock).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ type: 'out_of_service', reason: 'Deep clean' }) })));
  });
});
