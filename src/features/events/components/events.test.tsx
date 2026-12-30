import type { VenueCalendar as Calendar, EventDetail, EventFormOptions, VenueView } from '../queries';
import type { EventActions } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { EventForm } from './EventForm';
import { EventList } from './EventList';
import { EventStatusBar } from './EventStatusBar';
import { EventWarnings } from './EventWarnings';
import { VenueCalendar } from './VenueCalendar';
import { VenuesManager } from './VenuesManager';

// Halls and events on screen (Unit 14.2, FR-27.1).

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { 'href': string; 'children': React.ReactNode; 'className'?: string; 'aria-label'?: string; 'aria-current'?: 'page'; 'style'?: React.CSSProperties }) => (
    <a href={props.href} className={props.className} aria-label={props['aria-label']} aria-current={props['aria-current']} style={props.style}>{props.children}</a>
  ),
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const TODAY = '2026-12-07';
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const everest: VenueView = { id: ID(1), name: 'Everest Hall', nameNe: 'सगरमाथा हल', capacities: { theatre: 120, banquet: 80 }, halfDay: '15000.00', fullDay: '25000.00', evening: '20000.00', isActive: true, sort: 1 };
const annapurna: VenueView = { id: ID(2), name: 'Annapurna Room', nameNe: null, capacities: { boardroom: 20 }, halfDay: null, fullDay: '8000.00', evening: null, isActive: true, sort: 2 };
const options: EventFormOptions = { venues: [everest, annapurna], companies: [{ id: ID(5), name: 'Save the Himalaya', taxId: '601234567' }] };
const block = (n: number, extra: Partial<Calendar['blocks'][number]>): Calendar['blocks'][number] => ({
  sessionId: ID(n),
  eventId: ID(n),
  eventNo: n,
  name: `Event ${n}`,
  type: 'training',
  status: 'confirmed',
  optionExpired: false,
  venueId: everest.id,
  date: TODAY,
  start: '09:00',
  end: '17:00',
  overnight: false,
  ...extra,
});

describe('venue calendar (Unit 14.2)', () => {
  const calendar: Calendar = {
    start: TODAY,
    days: 7,
    venues: [{ id: everest.id, name: everest.name, isActive: true }, { id: annapurna.id, name: annapurna.name, isActive: true }],
    blocks: [
      block(3, { name: 'Training by NGO X' }),
      block(4, { name: 'Rai wedding', status: 'tentative', optionExpired: true, date: '2026-12-09', start: '18:00', end: '23:00' }),
      block(5, { name: 'Board meeting', status: 'enquiry', venueId: annapurna.id, date: '2026-12-08', start: '09:00', end: '13:00' }),
    ],
  };

  it('puts each venue\'s events under their day, linking to the event and saying its status', async () => {
    await render(wrap(<VenueCalendar propertySlug="pokhara" calendar={calendar} businessDate={TODAY} canManageVenues />));
    const table = page.getByRole('table', { name: 'Venues booked from 2026-12-07 to 2026-12-13' });

    await expect.element(table.getByRole('columnheader')).toHaveLength(8);
    await expect.element(table.getByRole('row')).toHaveLength(3);

    const training = page.getByRole('link', { name: 'Event 3, Training by NGO X, 09:00–17:00, Confirmed' });

    await expect.element(training).toHaveAttribute('href', `/dashboard/pokhara/events/${ID(3)}`);
    await expect.element(page.getByRole('link', { name: /Rai wedding, 18:00–23:00, Tentative, Option expired/ })).toBeVisible();
    // The business date's column is marked
    await expect.element(table.getByRole('columnheader', { name: /7/ }).first()).toHaveAttribute('aria-current', 'date');
  });

  it('draws a day as a time line, an evening past midnight cut at the edge', async () => {
    await render(wrap(<VenueCalendar propertySlug="pokhara" calendar={{ ...calendar, days: 1, blocks: [block(6, { name: 'New year party', start: '20:00', end: '01:00', overnight: true })] }} businessDate={TODAY} canManageVenues />));
    const party = page.getByRole('link', { name: /New year party, 20:00–01:00/ });

    await expect.element(party).toHaveStyle({ left: `${(1200 / 1440) * 100}%`, width: `${(240 / 1440) * 100}%` });
    await expect.element(page.getByText('Free all day')).toBeInTheDocument();
  });

  it('asks for venues first when there are none', async () => {
    await render(wrap(<VenueCalendar propertySlug="pokhara" calendar={{ ...calendar, venues: [], blocks: [] }} businessDate={TODAY} canManageVenues />));

    await expect.element(page.getByRole('link', { name: 'Set up venues' })).toHaveAttribute('href', '/dashboard/pokhara/settings/venues');
  });
});

describe('event list (Unit 14.2)', () => {
  it('lists events with their dates, venues and status, and filters through the address', async () => {
    await render(wrap(
      <EventList
        propertySlug="pokhara"
        filter={{ period: 'upcoming', status: null, type: null }}
        events={[
          { id: ID(3), eventNo: 3, name: 'Training by NGO X', type: 'training', status: 'tentative', optionDate: '2026-12-06', optionExpired: true, organiserName: 'NGO X', firstDay: '2026-12-09', lastDay: '2026-12-11', guaranteed: 45, venues: ['Everest Hall'] },
          { id: ID(4), eventNo: 4, name: 'Rai wedding', type: 'wedding', status: 'confirmed', optionDate: null, optionExpired: false, organiserName: 'Rai family', firstDay: '2026-12-20', lastDay: '2026-12-20', guaranteed: 70, venues: ['Everest Hall', 'Lawn'] },
        ]}
      />,
    ));
    const rows = page.getByRole('table', { name: 'Upcoming' }).getByRole('row');

    await expect.element(rows).toHaveLength(3);
    await expect.element(rows.nth(1)).toHaveTextContent(/Training by NGO X.*Training · NGO X.*9 Dec 2026 – 11 Dec 2026.*Everest Hall.*45.*Tentative.*Option expired/);
    await expect.element(rows.nth(2)).toHaveTextContent(/Everest Hall, Lawn/);
    await expect.element(page.getByRole('link', { name: 'Past' })).toHaveAttribute('href', '/dashboard/pokhara/events?view=list&period=past');

    await page.getByRole('combobox', { name: 'Status' }).selectOptions('Option expired');

    expect(router.push).toHaveBeenCalledWith('/dashboard/pokhara/events?view=list&period=upcoming&status=option_expired');
  });
});

describe('event form (Unit 14.2)', () => {
  const renderForm = async (extra: { event?: EventDetail | null; create?: ReturnType<typeof vi.fn> } = {}) => {
    const actions = {
      create: extra.create ?? vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7), eventNo: 7, version: 1 } }),
      update: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7), eventNo: 7, version: 2 } }),
    };
    await render(wrap(<EventForm property={property} options={options} businessDate={TODAY} currency="NPR" event={extra.event ?? null} actions={actions as unknown as EventActions} />));
    return actions;
  };

  it('starts with today and the first venue\'s full day at its price, and creates the enquiry', async () => {
    const actions = await renderForm();

    await expect.element(page.getByLabelText('Date')).toHaveValue(TODAY);
    await expect.element(page.getByRole('combobox', { name: 'Venue' })).toHaveValue(everest.id);
    await expect.element(page.getByRole('textbox', { name: 'Hire (NPR)' })).toHaveValue('25000.00');

    await page.getByLabelText('Name', { exact: true }).fill('Training by NGO X');
    await page.getByLabelText('Organisation').fill('NGO X');
    await page.getByLabelText('Contact person').fill('Sita Sharma');
    await page.getByLabelText('Expected').fill('50');
    await page.getByLabelText('Guaranteed').fill('45');
    // A half day fills its times and the venue's half-day price
    await page.getByRole('combobox', { name: 'Slot' }).selectOptions('Half day');

    await expect.element(page.getByLabelText('Ends')).toHaveValue('13:00');

    await page.getByRole('button', { name: 'Create enquiry' }).click();
    await vi.waitFor(() => expect(actions.create).toHaveBeenCalled());

    expect(actions.create.mock.calls[0]![0].input).toMatchObject({
      name: 'Training by NGO X',
      type: 'training',
      companyAccountId: null,
      organiserName: 'NGO X',
      contactName: 'Sita Sharma',
      days: [{ date: TODAY, expected: 50, guaranteed: 45, actual: null, sessions: [{ venueId: everest.id, slot: 'half_day', start: '09:00', end: '13:00', layout: 'theatre', price: '15000.00' }] }],
    });
    expect(router.push).toHaveBeenCalledWith(`/dashboard/pokhara/events/${ID(7)}`);
  });

  it('offers only the chosen venue\'s layouts, and says when an evening ends the next day', async () => {
    await renderForm();
    await page.getByRole('combobox', { name: 'Venue' }).selectOptions('Annapurna Room');

    await expect.element(page.getByRole('combobox', { name: 'Layout' })).toHaveValue('boardroom');
    await expect.element(page.getByRole('combobox', { name: 'Layout' }).getByRole('option')).toHaveLength(1);

    await page.getByLabelText('Starts').fill('20:00');
    await page.getByLabelText('Ends').fill('01:00');

    await expect.element(page.getByText('Ends the next day')).toBeVisible();
    await expect.element(page.getByRole('combobox', { name: 'Slot' })).toHaveValue('custom');
  });

  it('adds a day after the last with the same sessions, and takes the actual headcount only on or after the day', async () => {
    await renderForm();
    await page.getByRole('button', { name: 'Add day' }).click();

    await expect.element(page.getByLabelText('Date').nth(1)).toHaveValue('2026-12-08');
    await expect.element(page.getByLabelText('Date').nth(1)).toHaveFocus();
    await expect.element(page.getByRole('combobox', { name: 'Venue' }).nth(1)).toHaveValue(everest.id);
    await expect.element(page.getByLabelText('Actual').first()).toBeEnabled();
    await expect.element(page.getByLabelText('Actual').nth(1)).toBeDisabled();
  });

  it('names the confirmed event that holds the venue when a save is refused', async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { venueId: ['taken'], eventNo: ['12'], eventName: ['Rai wedding'], venue: ['Everest Hall'], date: ['2026-12-09'] } } });
    await renderForm({ create });
    await page.getByLabelText('Name', { exact: true }).fill('Training');
    await page.getByLabelText('Organisation').fill('NGO X');
    await page.getByLabelText('Contact person').fill('Sita Sharma');
    await page.getByLabelText('Expected').fill('5');
    await page.getByLabelText('Guaranteed').fill('5');
    await page.getByRole('button', { name: 'Create enquiry' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Everest Hall is booked by confirmed event 12 (Rai wedding) on 9 Dec 2026. Choose another venue or time.');
  });

  it('shows a field\'s problem in its row before sending', async () => {
    const actions = await renderForm();
    await page.getByRole('button', { name: 'Create enquiry' }).click();

    await expect.element(page.getByText('Name the event in 2 to 120 characters.')).toBeVisible();
    await expect.element(page.getByText('Name the organisation or choose a company account.')).toBeVisible();

    expect(actions.create).not.toHaveBeenCalled();
  });
});

describe('event status (Unit 14.2)', () => {
  const event: EventDetail = {
    id: ID(3),
    eventNo: 3,
    version: 4,
    status: 'tentative',
    optionDate: '2026-12-06',
    optionExpired: true,
    statusReason: null,
    warnings: [],
    fields: { name: 'Training', type: 'training', companyAccountId: null, organiserName: 'NGO X', organiserPan: null, contactName: 'Sita', contactPhone: null, contactEmail: null, notes: null, specialRequests: null, days: [] },
  };

  it('confirms in one press and says the option ran out', async () => {
    const setStatus = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(3), status: 'confirmed', version: 5 } });
    await render(wrap(<EventStatusBar property={property} event={event} businessDate={TODAY} setStatus={setStatus} />));

    await expect.element(page.getByText('Option expired on 6 Dec 2026')).toBeVisible();

    await page.getByRole('button', { name: 'Confirm' }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalled());

    expect(setStatus.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 4, status: 'confirmed' });

    await expect.element(page.getByText('Event confirmed. Its venues are held.')).toBeInTheDocument();
  });

  it('extends the option from the sheet, and cancels only with a reason', async () => {
    const setStatus = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<EventStatusBar property={property} event={event} businessDate={TODAY} setStatus={setStatus} />));
    await page.getByRole('button', { name: 'Extend option' }).click();

    await expect.element(page.getByLabelText('Option date')).toHaveValue('2026-12-10');

    await page.getByRole('button', { name: 'Hold', exact: true }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledTimes(1));

    expect(setStatus.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 4, status: 'tentative', optionDate: '2026-12-10' });

    await page.getByRole('button', { name: 'Cancel event' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel event' }).click();

    await expect.element(page.getByText('Give a reason in 2 to 500 characters.')).toBeVisible();

    await page.getByLabelText('Reason').fill('Funding fell through');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel event' }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledTimes(2));

    expect(setStatus.mock.calls[1]![0].input).toEqual({ id: ID(3), version: 4, status: 'cancelled', reason: 'Funding fell through' });
  });

  it('names what to check about a saved event', async () => {
    await render(wrap(
      <EventWarnings warnings={[
        { kind: 'clash', date: '2026-12-09', venue: 'Everest Hall', eventNo: 12, eventName: 'Rai wedding', status: 'tentative' },
        { kind: 'capacity', date: '2026-12-09', venue: 'Everest Hall', layout: 'banquet', seats: 80, guaranteed: 90 },
      ]}
      />,
    ));

    await expect.element(page.getByRole('heading', { name: '2 things to check' })).toBeVisible();
    await expect.element(page.getByText('Everest Hall on 9 Dec 2026 overlaps event 12 (Rai wedding, Tentative).')).toBeVisible();
    await expect.element(page.getByText('Everest Hall on 9 Dec 2026: 90 guaranteed, but the Banquet layout seats 80.')).toBeVisible();
  });
});

describe('venues (Unit 14.2)', () => {
  it('lists venues with their seats and prices, and adds one from the sheet', async () => {
    const actions = { create: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(8) } }), update: vi.fn(), setActive: vi.fn() };
    await render(wrap(<VenuesManager property={property} venues={[everest, { ...annapurna, isActive: false }]} currency="NPR" actions={actions} />));
    const rows = page.getByRole('table', { name: 'Venues' }).getByRole('row');

    await expect.element(rows.nth(1)).toHaveTextContent(/Everest Hall.*सगरमाथा हल.*Theatre 120.*Banquet 80.*15000.00.*25000.00.*20000.00/);
    await expect.element(rows.nth(2)).toHaveTextContent(/Annapurna Room.*Inactive/);

    await page.getByRole('button', { name: 'Add venue' }).click();
    await page.getByLabelText('Name', { exact: true }).fill('Lawn');
    await page.getByLabelText('Cocktail').fill('200');
    await page.getByLabelText('Evening').fill('30000');
    await page.getByRole('dialog').getByRole('button', { name: 'Add venue' }).click();
    await vi.waitFor(() => expect(actions.create).toHaveBeenCalled());

    expect(actions.create.mock.calls[0]![0].input).toEqual({ name: 'Lawn', nameNe: null, capacities: { cocktail: 200 }, halfDay: null, fullDay: null, evening: '30000', sort: 0 });
  });
});
