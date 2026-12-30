import type { TicketView, UntrackedBlock } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { MaintenanceDesk } from './MaintenanceDesk';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const ticket = (n: number, extra: Partial<TicketView>): TicketView => ({
  id: ID(n),
  title: `Ticket ${n}`,
  description: null,
  priority: 'normal',
  status: 'open',
  room: { id: ID(n), number: `10${n}` },
  venue: null,
  asset: null,
  assignedTo: null,
  block: null,
  blockEnded: false,
  fromTask: false,
  createdBy: 'user_hka',
  createdAt: `2026-12-0${n}T08:00:00.000Z`,
  ...extra,
});
const ok = (data: object) => vi.fn().mockResolvedValue({ ok: true, data });
const rooms = [{ id: ID(1), number: '101' }, { id: ID(2), number: '102' }];
const staff = [{ userId: 'user_eng', name: 'Bikash Rai' }];
const actions = () => ({ create: ok({ id: ID(7), blocked: false }), update: ok({}), setStatus: ok({ blockReleased: true }), blockRoom: ok({}), ticketForBlock: ok({ id: ID(8), blockAssignmentId: ID(5) }) });
const desk = (props: { tickets: TicketView[]; untracked?: UntrackedBlock[]; manage?: boolean; actions?: ReturnType<typeof actions> }) => wrap(
  <MaintenanceDesk
    tickets={props.tickets}
    untracked={props.untracked ?? []}
    rooms={rooms}
    staff={staff}
    property={property}
    businessDate="2026-12-07"
    can={{ create: true, manage: props.manage ?? true, block: props.manage ?? true }}
    actions={props.actions ?? actions()}
  />,
);

describe('MaintenanceDesk (Unit 3.3)', () => {
  const tickets = [
    ticket(1, { title: 'Ceiling leak', priority: 'urgent', block: { from: '2026-12-07', to: '2026-12-10' }, assignedTo: 'user_eng' }),
    ticket(2, { title: 'Shower drains slowly', status: 'in_progress', fromTask: true }),
    ticket(3, { title: 'Lift stops', room: null, asset: 'Lift', status: 'resolved' }),
    ticket(4, { title: 'Old lamp', status: 'closed' }),
  ];

  it('shows open, in-progress and resolved columns, with the out-of-order room', async () => {
    await render(desk({ tickets }));

    const open = page.getByRole('region', { name: /^Open/ });

    await expect.element(open.getByText('Ceiling leak', { exact: true })).toBeVisible();
    await expect.element(open.getByText('Urgent')).toBeVisible();
    await expect.element(open.getByText('Bikash Rai')).toBeVisible();
    await expect.element(open.getByText('Out of order through 9 Dec 2026')).toBeVisible();
    await expect.element(page.getByRole('region', { name: /^In progress/ }).getByText('From housekeeping')).toBeVisible();
    await expect.element(page.getByRole('region', { name: /^Resolved/ }).getByText('Lift', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Old lamp')).not.toBeInTheDocument();
  });

  it('marks a ticket fixed from the status the manager saw, and says the room is back', async () => {
    const calls = actions();
    await render(desk({ tickets, actions: calls }));
    await page.getByRole('button', { name: 'Mark fixed: Ceiling leak' }).click();

    expect(calls.setStatus).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(1), from: 'open', to: 'resolved' } }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Ceiling leak: Resolved. The room is back in service.');
  });

  it('lists every ticket, closed too, as a table', async () => {
    await render(desk({ tickets }));
    await page.getByRole('button', { name: 'List' }).click();
    await page.getByLabelText('Show closed').click();

    await expect.element(page.getByRole('rowheader', { name: 'Old lamp' })).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Old lamp/ }).getByText('Closed')).toBeVisible();
  });

  it('says which venue a fault is in, and which item', async () => {
    await render(desk({ tickets: [ticket(7, { title: 'Projector not working', room: null, venue: { id: ID(8), name: 'Everest Hall' }, asset: 'Projector' })] }));
    await page.getByRole('button', { name: 'List' }).click();

    await expect.element(page.getByRole('row', { name: /Projector not working/ })).toHaveTextContent(/Everest Hall · Projector/);
  });

  it('opens a ticket that takes the room out of order', async () => {
    const calls = actions();
    await render(desk({ tickets: [], actions: calls }));
    await page.getByRole('button', { name: 'New ticket' }).click();
    await page.getByLabelText('Room', { exact: true }).selectOptions('102');
    await page.getByLabelText('What\'s wrong').fill('Broken window');
    await page.getByLabelText('Priority').selectOptions('High');
    await page.getByLabelText('Take the room out of order').click();
    await page.getByLabelText('Back on').fill('2026-12-09');
    await page.getByRole('button', { name: 'Open ticket' }).click();

    expect(calls.create).toHaveBeenCalledWith(expect.objectContaining({
      input: { roomId: ID(2), venueId: null, venueEquipmentId: null, asset: null, title: 'Broken window', description: null, priority: 'high', assignedTo: null, block: { from: '2026-12-07', to: '2026-12-09' } },
    }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Ticket opened: Broken window.');
  });

  it('lets staff report without managing: no moves, no assignee, no out-of-order', async () => {
    const calls = actions();
    await render(desk({ tickets, manage: false, actions: calls }));

    await expect.element(page.getByRole('button', { name: /Mark fixed/ })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'New ticket' }).click();
    await page.getByLabelText('Somewhere else').click();
    await page.getByLabelText('What or where').fill('Lobby door');
    await page.getByLabelText('What\'s wrong').fill('Hinge squeaks');

    await expect.element(page.getByLabelText('Assigned to')).not.toBeInTheDocument();
    await expect.element(page.getByLabelText('Take the room out of order')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Open ticket' }).click();

    expect(calls.create).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ roomId: null, asset: 'Lobby door', block: null, assignedTo: null }) }));
  });

  it('lists rooms out of order without a ticket, opens one that takes over the block, and says when a ticket\'s room is back in service', async () => {
    const acts = actions();
    await render(desk({
      tickets: [ticket(6, { title: 'Broken window', blockEnded: true })],
      untracked: [{ id: ID(5), room: { id: ID(2), number: '102' }, from: '2026-12-07', to: '2026-12-09', reason: 'AC not cooling\nCompressor noise' }],
      actions: acts,
    }));

    await expect.element(page.getByText('Room back in service; the ticket is still open.')).toBeVisible();

    const list = page.getByRole('list', { name: /Out of order without a ticket/ });

    await expect.element(list).toHaveTextContent(/Room 102.*7 Dec 2026 – 8 Dec 2026.*AC not cooling/);

    await page.getByRole('button', { name: 'Open ticket: Room 102' }).click();

    await expect.element(page.getByLabelText('What\'s wrong')).toHaveValue('AC not cooling');

    await page.getByLabelText('Priority').selectOptions('high');
    await page.getByRole('dialog').getByRole('button', { name: 'Open ticket' }).click();

    await vi.waitFor(() => expect(acts.ticketForBlock).toHaveBeenCalledWith(expect.objectContaining({
      input: { blockId: ID(5), title: 'AC not cooling', description: null, priority: 'high', assignedTo: null },
    })));
  });
});
