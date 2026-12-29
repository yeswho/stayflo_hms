import type { BoardRoom } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { StatusBoard } from './StatusBoard';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const transitions = { dirty: ['pickup', 'clean'], pickup: ['clean', 'dirty'], clean: ['inspected', 'dirty'], inspected: ['dirty'] } as const;
const room = (n: number, extra: Partial<BoardRoom>): BoardRoom => ({ id: ID(n), number: `10${n}`, floor: '1', roomTypeCode: 'DLX', hkStatus: 'clean', occupancy: 'vacant', arrival: false, block: null, attendant: null, ...extra });
const rooms: BoardRoom[] = [
  room(1, { hkStatus: 'dirty', occupancy: 'due_out', attendant: 'user_hka' }),
  room(2, { hkStatus: 'clean', arrival: true }),
  room(3, { hkStatus: 'inspected', occupancy: 'occupied' }),
  room(4, { floor: '2', hkStatus: 'dirty', block: { type: 'out_of_order', reason: 'New carpet' } }),
];

async function renderBoard(extra: { can?: object; setStatus?: unknown } = {}) {
  const setStatus = (extra.setStatus ?? vi.fn().mockResolvedValue({ ok: true, data: {} })) as ReturnType<typeof vi.fn>;
  await render(wrap(
    <StatusBoard
      rooms={rooms}
      property={property}
      can={{ update: true, inspect: true, block: true, ...extra.can }}
      transitions={transitions}
      housekeepers={[{ userId: 'user_hka', name: 'Maya Tamang' }]}
      setStatus={setStatus as never}
    />,
  ));
  return setStatus;
}

describe('StatusBoard (Unit 3.1)', () => {
  it('shows each room\'s status, occupancy and block, with the moves the machine allows', async () => {
    await renderBoard();

    await expect.element(page.getByRole('row', { name: /101/ })).toHaveTextContent(/Dirty\s*Due out/);
    await expect.element(page.getByRole('row', { name: /102/ })).toHaveTextContent('Arrival today');
    await expect.element(page.getByRole('row', { name: /104/ })).toHaveTextContent(/Out of order\s*New carpet/);
    // Out of order leads the status cell, the cleaning status kept beside it in words
    await expect.element(page.getByRole('row', { name: /104/ }).getByRole('cell').nth(1)).toHaveTextContent(/^Out of order\s*Dirty$/);
    // Dirty: pick-up or clean; inspected: only dirty
    await expect.element(page.getByRole('button', { name: 'Mark pick-up 101' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Mark clean 101' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Mark inspected 101' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('row', { name: /103/ }).getByRole('button')).toHaveTextContent('Mark dirty');
    await expect.element(page.getByRole('link', { name: 'Block 102' })).toHaveAttribute('href', `/dashboard/pokhara/room-blocks?room=${ID(2)}`);
  });

  it('filters by floor, status and occupancy', async () => {
    await renderBoard();

    // 104 is dirty but out of order: it counts as out of order, not as a room to clean
    await page.getByLabelText('Status').selectOptions('Dirty (1)');

    await expect.element(page.getByText('1 of 4 rooms')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /104/ })).not.toBeInTheDocument();

    await page.getByLabelText('Status').selectOptions('Out of order (1)');
    await page.getByLabelText('Floor').selectOptions('Floor 2');

    await expect.element(page.getByRole('row', { name: /104/ })).toBeVisible();
    await expect.element(page.getByRole('row', { name: /101/ })).not.toBeInTheDocument();

    await page.getByLabelText('Occupancy').selectOptions('Due out');

    await expect.element(page.getByText('No rooms match these filters.')).toBeVisible();

    await page.getByLabelText('Floor').selectOptions('All floors');
    await page.getByLabelText('Status').selectOptions('All statuses');
    await page.getByLabelText('Occupancy').selectOptions('Arriving today');

    await expect.element(page.getByText('1 of 4 rooms')).toBeVisible();

    // By attendant (Unit 3.2)
    await page.getByLabelText('Occupancy').selectOptions('All');
    await page.getByLabelText('Attendant').selectOptions('Maya Tamang');

    await expect.element(page.getByText('1 of 4 rooms')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /101/ })).toHaveTextContent('Maya Tamang');
  });

  it('moves a room at once, sending the status it was seen in', async () => {
    const setStatus = await renderBoard();
    await page.getByRole('button', { name: 'Mark clean 101' }).click();

    expect(setStatus).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { roomId: ID(1), from: 'dirty', to: 'clean' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Room 101 is now Clean.');
    await expect.element(page.getByRole('row', { name: /101/ })).toHaveTextContent(/Clean/);
    await expect.element(page.getByRole('button', { name: 'Mark inspected 101' })).toBeVisible();
  });

  it('shows where a room went when someone else moved it first', async () => {
    await renderBoard({ setStatus: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { hkStatus: ['clean'] } } }) });
    await page.getByRole('button', { name: 'Mark pick-up 101' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Room 101 was changed to Clean since this page loaded.');
    await expect.element(page.getByRole('button', { name: 'Mark inspected 101' })).toBeVisible();
  });

  it('shows the board without moves or block links to staff who may only read it', async () => {
    await renderBoard({ can: { update: false, inspect: false, block: false } });

    await expect.element(page.getByRole('row', { name: /101/ })).toBeVisible();
    await expect.element(page.getByRole('button')).not.toBeInTheDocument();
    await expect.element(page.getByRole('link')).not.toBeInTheDocument();
  });
});
