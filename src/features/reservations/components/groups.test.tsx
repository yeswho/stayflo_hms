import type { GroupBlockDetail, GroupBlockRow, GroupChoices } from '../groupQueries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { GroupBlocks } from './GroupBlocks';
import { GroupBlockView } from './GroupBlockView';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const choices: GroupChoices = {
  types: [{ id: ID(1), code: 'DLX', name: 'Deluxe', maxOccupancy: 3, maxAdults: 3, maxChildren: 1 }, { id: ID(2), code: 'STE', name: 'Suite', maxOccupancy: 2, maxAdults: 2, maxChildren: 0 }],
  plans: [{ id: ID(5), code: 'BAR', name: 'Best available' }],
};
const row: GroupBlockRow = {
  id: ID(7),
  name: 'Sharma wedding',
  arrival: '2026-12-10',
  departure: '2026-12-12',
  releaseDate: '2026-12-08',
  status: 'open',
  contactName: 'Ram Sharma',
  roomNightsHeld: 8,
  roomNightsPicked: 3,
  reservations: 2,
  deposits: { scheduled: '50000.00', outstanding: '25000.00', overdue: '20000.00' },
};
const block: GroupBlockDetail = {
  id: ID(7),
  name: 'Sharma wedding',
  ratePlanId: ID(5),
  arrival: '2026-12-10',
  departure: '2026-12-12',
  releaseDate: '2026-12-08',
  status: 'open',
  releasedAt: null,
  folioId: ID(8),
  contactName: 'Ram Sharma',
  contactEmail: 'ram@example.com',
  contactPhone: null,
  notes: null,
  version: 3,
  plan: { code: 'BAR', name: 'Best available', mealPlan: 'CP' },
  currency: 'NPR',
  businessDate: '2026-12-07',
  dates: ['2026-12-10', '2026-12-11'],
  rooms: [
    { roomTypeId: ID(1), code: 'DLX', name: 'Deluxe', rate: '4000.00', nights: [{ night: '2026-12-10', held: 3, picked: 2 }, { night: '2026-12-11', held: 3, picked: 1 }] },
    { roomTypeId: ID(2), code: 'STE', name: 'Suite', rate: '6000.00', nights: [{ night: '2026-12-10', held: 1, picked: 0 }, { night: '2026-12-11', held: 1, picked: 0 }] },
  ],
  roomNightsHeld: 8,
  roomNightsPicked: 3,
  reservations: [
    { id: ID(3), confirmationNo: 'POK-100010', status: 'confirmed', arrival: '2026-12-10', departure: '2026-12-12', adults: 2, children: 0, roomTypeCode: 'DLX', guest: { firstName: 'Asha', lastName: 'Gurung', vip: false }, total: '8000.00' },
  ],
  deposits: {
    lines: [
      { id: ID(4), dueDate: '2026-12-01', label: null, amount: '20000.00', paid: '0.00', state: 'overdue', reminded: true },
      { id: ID(6), dueDate: '2026-12-09', label: 'Balance', amount: '30000.00', paid: '0.00', state: 'due', reminded: false },
    ],
    scheduled: '50000.00',
    paid: '0.00',
    outstanding: '50000.00',
    overdue: '20000.00',
  },
};
const ok = (data: unknown) => vi.fn(async () => ({ ok: true as const, data }));

describe('group blocks', () => {
  it('lists groups with room nights used and overdue deposits, and links each to its page', async () => {
    const screen = await render(wrap(<GroupBlocks property={property} blocks={[row]} past={false} currency="NPR" businessDate="2026-12-07" horizonEnd="2027-12-07" choices={choices} createBlock={null} />));

    await expect.element(screen.getByRole('link', { name: 'Sharma wedding' })).toHaveAttribute('href', `/dashboard/pokhara/groups/${ID(7)}`);
    await expect.element(screen.getByText('3 of 8')).toBeVisible();
    await expect.element(screen.getByText(/overdue/)).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'New group' })).not.toBeInTheDocument();
  });

  it('holds a new group\'s rooms night by night and opens its page', async () => {
    const create = ok({ id: ID(7) });
    const screen = await render(wrap(<GroupBlocks property={property} blocks={[]} past={false} currency="NPR" businessDate="2026-12-07" horizonEnd="2027-12-07" choices={choices} createBlock={create} />));
    await screen.getByRole('button', { name: 'New group' }).click();
    await screen.getByLabelText('Group name').fill('Thapa tour');
    await screen.getByLabelText('Price per night for DLX').fill('4500');
    // Defaults: arrival in 14 days for 2 nights
    await screen.getByLabelText(/^DLX rooms on/).first().fill('4');
    await screen.getByLabelText(/^DLX rooms on/).nth(1).fill('2');
    await screen.getByRole('button', { name: 'Hold rooms' }).click();

    await vi.waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ name: 'Thapa tour', arrival: '2026-12-21', departure: '2026-12-23', rooms: [{ roomTypeId: ID(1), rate: '4500', counts: [4, 2] }] }),
    })));

    expect(router.push).toHaveBeenCalledWith(`/dashboard/pokhara/groups/${ID(7)}`);
  });

  it('says the group price is missing, not only marks it', async () => {
    const create = ok({ id: ID(7) });
    const screen = await render(wrap(<GroupBlocks property={property} blocks={[]} past={false} currency="NPR" businessDate="2026-12-07" horizonEnd="2027-12-07" choices={choices} createBlock={create} />));
    await screen.getByRole('button', { name: 'New group' }).click();
    await screen.getByLabelText('Group name').fill('Thapa tour');
    await screen.getByLabelText(/^DLX rooms on/).first().fill('2');
    await screen.getByRole('button', { name: 'Hold rooms' }).click();

    await expect.element(screen.getByText('Enter a price above zero.')).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });

  it('explains rooms that aren\'t free by type and night', async () => {
    const create = vi.fn(async () => ({ ok: false as const, error: { code: 'NO_AVAILABILITY' as const, message: 'x', fieldErrors: { roomTypeId: [ID(1)], nights: ['2026-12-22'] } } }));
    const screen = await render(wrap(<GroupBlocks property={property} blocks={[]} past={false} currency="NPR" businessDate="2026-12-07" horizonEnd="2027-12-07" choices={choices} createBlock={create} />));
    await screen.getByRole('button', { name: 'New group' }).click();
    await screen.getByLabelText('Group name').fill('Thapa tour');
    await screen.getByLabelText('Price per night for DLX').fill('4500');
    await screen.getByLabelText(/^DLX rooms on/).first().fill('9');
    await screen.getByRole('button', { name: 'Hold rooms' }).click();

    await expect.element(screen.getByRole('alert')).toHaveTextContent('Not enough DLX rooms are free on 22 Dec 2026.');
  });

  it('starts the cut-off date from the arrival, says what it means, and keeps a date set by hand', async () => {
    const screen = await render(wrap(<GroupBlocks property={property} blocks={[]} past={false} currency="NPR" businessDate="2026-12-07" horizonEnd="2027-12-07" choices={choices} createBlock={ok({ id: ID(7) })} />));
    await screen.getByRole('button', { name: 'New group' }).click();
    const cutOff = screen.getByLabelText('Cut-off date');

    // Arrival in 14 days: two weeks before it would be today, so halfway there instead
    await expect.element(cutOff).toHaveValue('2026-12-13');
    await expect.element(cutOff).toHaveAccessibleDescription('Rooms stay held for the group until 13 Dec 2026. From 14 Dec 2026, rooms without a guest go back on sale.');

    await screen.getByLabelText('Arrival').fill('2027-01-20');

    await expect.element(cutOff).toHaveValue('2027-01-06');

    await cutOff.fill('2027-01-10');
    await screen.getByLabelText('Arrival').fill('2027-01-25');

    await expect.element(cutOff).toHaveValue('2027-01-10');
  });
});

describe('group block page', () => {
  const view = (extra: Partial<Parameters<typeof GroupBlockView>[0]> = {}) => (
    <GroupBlockView
      property={property}
      block={block}
      choices={choices}
      horizonEnd="2027-12-07"
      manage={{ update: ok({}), release: ok({}), saveDeposits: ok({}) }}
      pickUp={ok({ id: ID(3), confirmationNo: 'POK-100011' })}
      canOpenAccount
      guestPicker={onSelect => <button type="button" onClick={() => onSelect({ id: ID(3), name: 'Bikash Rai' })}>Pick Bikash</button>}
      {...extra}
    />
  );

  it('shows rooms used of held per night, the rooming list and deposits against the account', async () => {
    const screen = await render(wrap(view()));

    await expect.element(screen.getByText('3 of 8 room nights used · 5 free')).toBeVisible();
    await expect.element(screen.getByText('2 of 3 rooms used')).toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'POK-100010' })).toHaveAttribute('href', `/dashboard/pokhara/reservations/${ID(3)}`);
    await expect.element(screen.getByText('Overdue', { exact: true })).toBeVisible();
    await expect.element(screen.getByText('Reminder sent')).toBeVisible();
    await expect.element(screen.getByRole('link', { name: 'Open the group\'s account' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${ID(8)}`);
  });

  it('adds a guest from the block, with the stay defaulting to the group\'s dates', async () => {
    const pickUp = ok({ id: ID(3), confirmationNo: 'POK-100011' });
    const screen = await render(wrap(view({ pickUp })));
    await screen.getByRole('button', { name: 'Add guest' }).click();
    await screen.getByRole('button', { name: 'Pick Bikash' }).click();
    await screen.getByRole('button', { name: 'Add to group' }).click();

    await vi.waitFor(() => expect(pickUp).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ blockId: ID(7), guestId: ID(3), roomTypeId: ID(1), arrival: '2026-12-10', departure: '2026-12-12', adults: 2 }),
    })));

    await expect.element(screen.getByRole('status')).toHaveTextContent('Reservation POK-100011 added to the group.');
  });

  it('releases the unused rooms after saying how many go back on sale', async () => {
    const release = ok({});
    const screen = await render(wrap(view({ manage: { update: ok({}), release, saveDeposits: ok({}) } })));
    await screen.getByRole('button', { name: 'Release rooms' }).click();

    await expect.element(screen.getByText('5 room nights go back on sale.')).toBeVisible();

    await screen.getByRole('button', { name: 'Release rooms' }).last().click();

    await vi.waitFor(() => expect(release).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(7), version: 3 } })));
  });

  it('shows how many rooms each night already uses when the block is changed', async () => {
    const screen = await render(wrap(view()));
    await screen.getByRole('button', { name: 'Edit group' }).click();

    await expect.element(screen.getByLabelText(/^DLX rooms on 10 Dec/)).toHaveAccessibleDescription('2 used');
  });

  it('saves the deposit schedule as a whole', async () => {
    const saveDeposits = ok({});
    const screen = await render(wrap(view({ manage: { update: ok({}), release: ok({}), saveDeposits } })));
    await screen.getByRole('button', { name: 'Deposits' }).click();
    await screen.getByRole('button', { name: 'Remove Deposit 1' }).click();
    await userEvent.clear(screen.getByLabelText('Amount (NPR)'));
    await screen.getByLabelText('Amount (NPR)').fill('45000');
    await screen.getByRole('button', { name: 'Save' }).click();

    await vi.waitFor(() => expect(saveDeposits).toHaveBeenCalledWith(expect.objectContaining({
      input: { blockId: ID(7), version: 3, deposits: [{ dueDate: '2026-12-09', amount: '45000', label: 'Balance' }] },
    })));
  });

  it('shows a released block without adding guests or releasing again', async () => {
    const screen = await render(wrap(view({ block: { ...block, status: 'released', releasedAt: new Date() } })));

    await expect.element(screen.getByRole('button', { name: 'Add guest' })).not.toBeInTheDocument();
    await expect.element(screen.getByRole('button', { name: 'Release rooms' })).not.toBeInTheDocument();
    await expect.element(page.getByText(/rooms nobody used went back on sale/)).toBeVisible();
  });
});
