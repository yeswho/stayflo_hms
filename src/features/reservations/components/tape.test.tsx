import type { TapeBar, TapeChart as TapeChartData, TapeStay } from '../tape';
import type { TapeTools } from './TapeChart';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { TapeChart } from './TapeChart';
import { TapeList } from './TapeList';
import { TapeToolbar } from './TapeToolbar';

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a {...props}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const stay = (n: number, guestName: string, arrival: string, departure: string, status: TapeStay['status'] = 'confirmed'): TapeStay =>
  ({ reservationId: `r${n}`, confirmationNo: `POK-10000${n}`, guestName, status, arrival, departure, adults: 2, children: 1, version: 3, roomTypeId: 't1', ratePlanId: 'p1', guarantee: 'card', specialRequests: null, source: 'phone', channel: null, channelRef: null });
const bar = (id: string, start: string, end: string, s: TapeStay | null, extra: Partial<TapeBar> = {}): TapeBar =>
  ({ id, kind: 'stay', start, end, continuesBefore: false, continuesAfter: false, stay: s, reason: null, ...extra });

const chart: TapeChartData = {
  start: '2026-12-07',
  end: '2026-12-14',
  businessDate: '2026-12-07',
  days: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'],
  types: [
    {
      id: 't1',
      code: 'DLX',
      name: 'Deluxe',
      unassigned: [[bar('unassigned:r4:2026-12-09', '2026-12-09', '2026-12-11', stay(4, 'Bina Rai', '2026-12-09', '2026-12-11'))]],
      rooms: [
        { id: 'a', number: '101', floor: '1', hkStatus: 'dirty', outOfService: [{ start: '2026-12-07', end: '2026-12-09', reason: 'TV remote' }], bars: [
          bar('h1', '2026-12-07', '2026-12-09', stay(1, 'Asha Gurung', '2026-12-05', '2026-12-09', 'checked_in'), { continuesBefore: true }),
          bar('h2', '2026-12-09', '2026-12-12', { ...stay(2, 'Ram Thapa', '2026-12-09', '2026-12-12'), source: 'ota', channel: 'Booking.com', channelRef: '4012558221' }),
        ] },
        { id: 'b', number: '102', floor: '1', hkStatus: 'clean', outOfService: [], bars: [] },
        { id: 'c', number: '103', floor: '1', hkStatus: 'inspected', outOfService: [], bars: [
          bar('h3', '2026-12-10', '2026-12-12', null, { kind: 'out_of_order', reason: 'Leak' }),
        ] },
      ],
    },
  ],
};

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000009' };
const ok = (data: object) => vi.fn().mockResolvedValue({ ok: true, data });
const tools = (extra: Partial<TapeTools> = {}): TapeTools => ({
  can: { assign: true, modify: true, block: true },
  assign: ok({ changed: true, outOfService: false }),
  unassign: ok({}),
  autoAssign: ok({ assigned: 2, unassigned: ['POK-100009'] }),
  modify: ok({}),
  preview: vi.fn().mockResolvedValue({ ok: true, changed: true, nights: [], totalBefore: '9000.00', totalAfter: '13500.00' }),
  ...extra,
});
/** Drags `from` (a bar) to the middle of `to` (a row) with pointer events, as a mouse would. */
async function drag(from: HTMLElement, to: HTMLElement, dx = 0) {
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const at = (x: number, y: number) => ({ clientX: x, clientY: y, pointerId: 1, button: 0, bubbles: true, isPrimary: true });
  const x = a.left + 30;
  from.dispatchEvent(new PointerEvent('pointerdown', at(x, a.top + a.height / 2)));
  for (const step of [0.25, 0.5, 1]) {
    from.dispatchEvent(new PointerEvent('pointermove', at(x + dx * step, a.top + a.height / 2 + (b.top + b.height / 2 - a.top - a.height / 2) * step)));
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  from.dispatchEvent(new PointerEvent('pointerup', at(x + dx, b.top + b.height / 2)));
  from.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}
const row = (name: string) => page.getByRole('group', { name }).element() as HTMLElement;
const barEl = (name: RegExp) => page.getByRole('button', { name }).element() as HTMLElement;

describe('TapeChart', () => {
  it('draws rooms by type with their stays, blocks and the stays without a room', async () => {
    await render(wrap(<TapeChart chart={chart} property={property} calendar="nepal" currency="NPR" tools={tools()} />));

    await expect.element(page.getByText('DLX')).toBeVisible();
    await expect.element(page.getByText('1 stay without a room')).toBeVisible();
    await expect.element(page.getByRole('group', { name: 'Room 101, Dirty' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'POK-100001, Asha Gurung, 5 Dec 2026 – 9 Dec 2026, In house' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'POK-100004, Bina Rai, 9 Dec 2026 – 11 Dec 2026, No room yet' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Out of order, 10 Dec 2026 – 11 Dec 2026: Leak' })).toBeVisible();
    expect(page.getByText('Out of service: TV remote').elements()).toHaveLength(1);

    // A stay that began before the window starts at its edge; one that begins in it, at mid-afternoon
    const style = (name: RegExp) => (page.getByRole('button', { name }).element() as HTMLElement).style.left;

    expect(style(/Asha/)).toBe('calc(0% + 2px)');
    expect(style(/Ram/)).toBe('calc(35.7143% + 2px)');
  });

  it('moves between bars with the arrow keys and opens one with Enter', async () => {
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={tools({ can: { assign: false, modify: false, block: false } })} />));
    // One tab stop for the whole chart: the first bar
    await userEvent.tab();

    await expect.element(page.getByRole('button', { name: /Bina Rai/ })).toHaveFocus();

    await userEvent.keyboard('{ArrowDown}');

    await expect.element(page.getByRole('button', { name: /Ram Thapa/ })).toHaveFocus();

    await userEvent.keyboard('{ArrowLeft}');

    await expect.element(page.getByRole('button', { name: /Asha Gurung/ })).toHaveFocus();

    await userEvent.keyboard('{ArrowDown}');

    await expect.element(page.getByRole('button', { name: /Out of order/ })).toHaveFocus();

    await userEvent.keyboard('{ArrowUp}{ArrowRight}{Enter}');
    const details = page.getByRole('dialog');

    await expect.element(details).toHaveTextContent('Ram Thapa');
    await expect.element(details).toHaveTextContent('2 adults, 1 child');
    await expect.element(details.getByRole('link', { name: 'Open reservation' })).toHaveAttribute('href', '/dashboard/pokhara/reservations/r2');

    await userEvent.keyboard('{Escape}');

    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /Ram Thapa/ })).toHaveFocus();
  });
});

describe('TapeList and TapeToolbar', () => {
  it('lists every room, block and stay without a room as table rows', async () => {
    await render(wrap(<TapeList chart={chart} propertySlug="pokhara" />));

    await expect.element(page.getByRole('row', { name: /102/ })).toHaveTextContent('Free all window · Clean');
    await expect.element(page.getByRole('row', { name: /Asha/ })).toHaveTextContent('101Asha GurungPOK-1000015 Dec 2026 – 9 Dec 2026In house');
    await expect.element(page.getByRole('row', { name: /Leak/ })).toHaveTextContent('103Out of orderLeak10 Dec 2026 – 11 Dec 2026');
    await expect.element(page.getByRole('row', { name: /TV remote/ })).toHaveTextContent('101Out of serviceTV remote7 Dec 2026 – 8 Dec 2026');
    await expect.element(page.getByRole('row', { name: /Bina/ })).toHaveTextContent('No roomBina RaiPOK-1000049 Dec 2026 – 11 Dec 2026No room yet');
  });

  it('links to earlier and later windows, other lengths and the list', async () => {
    await render(wrap(<TapeToolbar propertySlug="pokhara" start="2026-12-07" days={7} view="chart" businessDate="2026-12-07" source={null} />));

    await expect.element(page.getByRole('link', { name: 'Previous 7 nights' })).toHaveAttribute('href', '/dashboard/pokhara/tape-chart?start=2026-11-30&days=7');
    await expect.element(page.getByRole('link', { name: 'Next 7 nights' })).toHaveAttribute('href', '/dashboard/pokhara/tape-chart?start=2026-12-14&days=7');
    await expect.element(page.getByRole('link', { name: '7 nights', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect.element(page.getByRole('link', { name: '31 nights', exact: true })).toHaveAttribute('href', '/dashboard/pokhara/tape-chart?start=2026-12-07&days=31');
    await expect.element(page.getByRole('link', { name: 'List' })).toHaveAttribute('href', '/dashboard/pokhara/tape-chart?start=2026-12-07&days=7&view=list');
  });
});

describe('TapeChart changes (Unit 2.6)', () => {
  // The front desk's screen: every night of the window in view, as a pointer would see it
  beforeEach(async () => {
    await page.viewport(1280, 800);
  });

  it('moves a stay to the room it is dropped on, at once, and saves it', async () => {
    const t = tools();
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));

    await drag(barEl(/Ram Thapa/), row('Room 102, Clean'));

    // Shown in 102 before the server answers; nothing opens on the drop
    await expect.element(page.getByRole('group', { name: 'Room 102, Clean' }).getByRole('button', { name: /Ram Thapa/ })).toBeVisible();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(page.getByRole('status')).toHaveTextContent('POK-100002 moved to room 102.');
    expect(t.assign).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: 'r2', roomId: 'b', from: '2026-12-09' } }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('puts the stay back where it was when the server refuses the drop', async () => {
    const t = tools({ assign: vi.fn().mockResolvedValue({ ok: false, error: { code: 'ROOM_CONFLICT', message: 'x', fieldErrors: { roomId: ['occupied'], holders: ['POK-100007'] } } }) });
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));

    await drag(barEl(/Bina Rai/), row('Room 102, Clean'));

    await expect.element(page.getByRole('alert')).toHaveTextContent('Room 102 is taken on those nights (POK-100007). POK-100004 stays where it was.');
    await expect.element(page.getByRole('group', { name: 'DLX stays without a room' }).getByRole('button', { name: /Bina Rai/ })).toBeVisible();
    expect(page.getByRole('group', { name: 'Room 102, Clean' }).getByRole('button').elements()).toHaveLength(0);
  });

  it('refuses a drop on a room taken on those nights without asking the server', async () => {
    const t = tools();
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));

    await drag(barEl(/Bina Rai/), row('Room 101, Dirty'));

    await expect.element(page.getByRole('alert')).toHaveTextContent('Room 101 is taken on those nights (POK-100002)');
    expect(t.assign).not.toHaveBeenCalled();
  });

  it('moves with Alt and the arrow keys, keeping focus on the stay', async () => {
    const t = tools();
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));
    barEl(/Ram Thapa/).focus();

    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');

    await vi.waitFor(() => expect(t.assign).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: 'r2', roomId: 'b', from: '2026-12-09' } })));

    await expect.element(page.getByRole('group', { name: 'Room 102, Clean' }).getByRole('button', { name: /Ram Thapa/ })).toHaveFocus();
  });

  it('re-quotes a new departure before saving it, and keeps the old one when cancelled', async () => {
    const t = tools();
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));
    barEl(/Ram Thapa/).focus();

    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');

    await expect.element(page.getByRole('heading', { name: 'New dates for POK-100002' })).toBeVisible();
    await expect.element(page.getByText('NPR 13,500.00')).toBeVisible();
    expect(t.preview).toHaveBeenCalledWith('pokhara', expect.objectContaining({ id: 'r2', version: 3, arrival: '2026-12-09', departure: '2026-12-13', guarantee: 'card', override: null }));

    await page.getByRole('button', { name: 'Keep old dates' }).click();

    expect(t.modify).not.toHaveBeenCalled();

    barEl(/Ram Thapa/).focus();
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}');
    await page.getByRole('button', { name: 'Save new dates' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('POK-100002 now runs 9 Dec 2026 – 13 Dec 2026.');
    expect(t.modify).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ departure: '2026-12-13' }) }));
  });

  it('auto-assigns the day\'s arrivals and says what it couldn\'t place', async () => {
    const t = tools();
    await render(wrap(<TapeChart chart={chart} property={property} calendar="gregorian" currency="NPR" tools={t} />));

    await page.getByRole('button', { name: 'Auto-assign arrivals 7 Dec 2026' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('2 arrivals got rooms. No free room for POK-100009.');
    expect(t.autoAssign).toHaveBeenCalledWith(expect.objectContaining({ input: { date: '2026-12-07' } }));
  });

  it('filters by source: the select keeps the window, the links keep the source (Unit 9.5)', async () => {
    await render(wrap(<TapeToolbar propertySlug="pokhara" start="2026-12-07" days={7} view="list" businessDate="2026-12-07" source="ota" />));

    await expect.element(page.getByRole('link', { name: '31 nights', exact: true })).toHaveAttribute('href', '/dashboard/pokhara/tape-chart?start=2026-12-07&days=31&view=list&source=ota');

    await page.getByLabelText('Source').selectOptions('Direct');

    expect(router.push).toHaveBeenLastCalledWith('/dashboard/pokhara/tape-chart?start=2026-12-07&days=7&view=list&source=direct');

    await page.getByLabelText('Source').selectOptions('All sources');

    expect(router.push).toHaveBeenLastCalledWith('/dashboard/pokhara/tape-chart?start=2026-12-07&days=7&view=list');
  });

  it('lists only the stays of the filtered source, with the OTA and its code', async () => {
    await render(wrap(<TapeList chart={chart} propertySlug="pokhara" source="ota" />));

    await expect.element(page.getByRole('row', { name: /Ram/ })).toHaveTextContent('101Ram ThapaPOK-100002Booking.com · 40125582219 Dec 2026 – 12 Dec 2026Confirmed');
    expect(page.getByRole('row', { name: /Asha|Bina|Free|Leak/ }).elements().map(e => e.textContent)).toEqual([]);
  });
});
