import type { VenueCalendar as Calendar, EventDetail, EventFormOptions, VenueSetupView, VenueView } from '../queries';
import type { EventActions, PropertyAction } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { AttendeesSection } from './AttendeesSection';
import { EventEstimate } from './EventEstimate';
import { EventForm } from './EventForm';
import { EventList } from './EventList';
import { AttendanceSheet, EventOrderSheet, EventQuotation } from './EventPaperwork';
import { EventStatusBar } from './EventStatusBar';
import { EventTermsForm } from './EventTermsForm';
import { EventWarnings } from './EventWarnings';
import { GroupLinkSection } from './GroupLinkSection';
import { VenueCalendar } from './VenueCalendar';
import { VenuesManager } from './VenuesManager';

// Halls and events on screen (Units 14.2–14.4, FR-27.1–27.4).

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
const everest: VenueView = { id: ID(1), category: 'banquet_hall', name: 'Everest Hall', nameNe: 'सगरमाथा हल', capacities: { theatre: 120, banquet: 80 }, halfDay: '15000.00', fullDay: '25000.00', evening: '20000.00', isActive: true, sort: 1 };
const annapurna: VenueView = { id: ID(2), category: 'meeting_room', name: 'Annapurna Room', nameNe: null, capacities: { boardroom: 20 }, halfDay: null, fullDay: '8000.00', evening: null, isActive: true, sort: 2 };
const lunch = { id: ID(6), name: 'Veg lunch', nameNe: null, category: 'Banquet', price: '850.00', isVeg: true, chargeCodeId: ID(8) };
const percentTax = (code: string, name: string, rateBps: number, compoundOrder: number) => ({ taxCodeId: code, code, name, kind: 'percent' as const, rateBps, amountMinor: null, inclusive: false, compoundOrder, validFrom: null, validTo: null, slabMinMinor: null, slabMaxMinor: null });
// Nepal: service charge 10 %, then VAT 13 % on the charge and the service charge
const NEPAL_TAXES = [percentTax('SC', 'Service charge', 1000, 1), percentTax('VAT', 'VAT', 1300, 2)];
const options: EventFormOptions = {
  venues: [everest, annapurna],
  companies: [{ id: ID(5), name: 'Save the Himalaya', taxId: '601234567' }],
  catering: [lunch],
  chargeCodes: [{ id: ID(7), code: 'EVENT_PKG', name: 'Event package' }, { id: ID(8), code: 'EVENT_EXTRA', name: 'Event extras' }],
  defaultCodes: { package: ID(7), extra: ID(8), other: ID(8) },
  terms: { discountLimitBps: 1000, freeCancelDays: 7, cancelFee: { kind: 'percent', value: '25' } },
  hallCode: ID(0),
  taxes: { [ID(0)]: NEPAL_TAXES, [ID(7)]: NEPAL_TAXES, [ID(8)]: NEPAL_TAXES },
  equipment: [],
  bookings: [],
  timezone: 'Asia/Kathmandu',
};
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
    await expect.element(page.getByRole('link', { name: /Rai wedding, 18:00–23:00, Tentative, Hold ran out/ })).toBeVisible();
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
    await expect.element(rows.nth(1)).toHaveTextContent(/Training by NGO X.*Training · NGO X.*9 Dec 2026 – 11 Dec 2026.*Everest Hall.*45.*Tentative.*Hold ran out/);
    await expect.element(rows.nth(2)).toHaveTextContent(/Everest Hall, Lawn/);
    await expect.element(page.getByRole('link', { name: 'Past' })).toHaveAttribute('href', '/dashboard/pokhara/events?view=list&period=past');

    await page.getByRole('combobox', { name: 'Status' }).selectOptions('Hold ran out');

    expect(router.push).toHaveBeenCalledWith('/dashboard/pokhara/events?view=list&period=upcoming&status=option_expired');
  });
});

describe('event form (Unit 14.2)', () => {
  const renderForm = async (extra: { event?: EventDetail | null; create?: ReturnType<typeof vi.fn>; canDiscountMore?: boolean } = {}) => {
    const actions = {
      create: extra.create ?? vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7), eventNo: 7, version: 1 } }),
      update: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7), eventNo: 7, version: 2 } }),
    };
    await render(wrap(<EventForm property={property} options={options} businessDate={TODAY} currency="NPR" event={extra.event ?? null} actions={actions as unknown as EventActions} canDiscountMore={extra.canDiscountMore} />));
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
      days: [{ date: TODAY, expected: 50, guaranteed: 45, actual: null, sessions: [{ venueId: everest.id, slot: 'half_day', start: '09:00', end: '13:00', layout: 'theatre', price: '15000.00' }], meals: [] }],
      lines: [],
      discount: null,
      freeCancelUntil: null,
      cancelFee: { kind: 'percent', value: '25' },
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

  it('says a Nepal PAN is 9 digits, takes no more, and explains a refused one', async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION', message: 'x', fieldErrors: { organiserPan: ['pan'] } } });
    await renderForm({ create });
    const pan = page.getByRole('textbox', { name: 'PAN / VAT number' });

    await expect.element(pan).toHaveAccessibleDescription('9 digits, printed on the VAT invoice.');
    await expect.element(pan).toHaveAttribute('maxlength', '9');

    await page.getByLabelText('Name', { exact: true }).fill('Training');
    await page.getByLabelText('Organisation').fill('NGO X');
    await pan.fill('60123456');
    await page.getByLabelText('Contact person').fill('Sita Sharma');
    await page.getByLabelText('Expected').fill('5');
    await page.getByLabelText('Guaranteed').fill('5');
    await page.getByRole('button', { name: 'Create enquiry' }).click();

    await expect.element(pan).toHaveAccessibleDescription('A PAN is 9 digits.');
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

const billing: EventDetail['billing'] = { items: [], gross: '0.00', discount: '0.00', net: '0.00', taxes: [], tax: '0.00', total: '0.00', uncoded: 0, discountLimitBps: 1000, overLimit: false };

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
    billing,
    account: { folioId: ID(4), paid: '0.00', balance: '0.00' },
    cancellation: { freeUntil: '2026-12-20', isDefault: true, feeNow: '0.00', waivedReason: null },
    lastDay: '2026-12-27',
    closedAt: null,
    attendees: [],
    group: null,
    fields: { name: 'Training', type: 'training', companyAccountId: null, organiserName: 'NGO X', organiserPan: null, contactName: 'Sita', contactPhone: null, contactEmail: null, notes: null, specialRequests: null, days: [], lines: [], discount: null, freeCancelUntil: null, cancelFee: { kind: 'percent', value: '25' } },
  };
  const bar = (setStatus: PropertyAction) => <EventStatusBar property={property} event={event} businessDate={TODAY} currency="NPR" setStatus={setStatus} close={null} canWaive={false} />;

  it('confirms in one press and says the option ran out', async () => {
    const setStatus = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(3), status: 'confirmed', version: 5 } });
    await render(wrap(bar(setStatus)));

    await expect.element(page.getByText('Hold ran out on 6 Dec 2026')).toBeVisible();

    await page.getByRole('button', { name: 'Confirm' }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalled());

    expect(setStatus.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 4, status: 'confirmed' });

    await expect.element(page.getByText('Event confirmed. Its venues are held.')).toBeInTheDocument();
  });

  it('extends the option from the sheet, and cancels only with a reason', async () => {
    const setStatus = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(bar(setStatus)));
    await page.getByRole('button', { name: 'Hold longer' }).click();

    await expect.element(page.getByLabelText('Hold until')).toHaveValue('2026-12-10');

    await page.getByRole('button', { name: 'Hold', exact: true }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledTimes(1));

    expect(setStatus.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 4, status: 'tentative', optionDate: '2026-12-10' });

    await page.getByRole('button', { name: 'Cancel event' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel event' }).click();

    await expect.element(page.getByText('Give a reason in 2 to 500 characters.')).toBeVisible();

    await page.getByLabelText('Reason').fill('Funding fell through');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel event' }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalledTimes(2));

    expect(setStatus.mock.calls[1]![0].input).toEqual({ id: ID(3), version: 4, status: 'cancelled', reason: 'Funding fell through', waiveFeeReason: null });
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

describe('venues', () => {
  const setup = (venue: VenueView, extra: Partial<VenueSetupView> = {}): VenueSetupView => ({ ...venue, equipment: [], faults: [], ...extra });
  const projector = { id: ID(7), preset: 'projector' as const, name: null, quantity: 1 };
  const annapurnaSetup = setup(annapurna, {
    equipment: [projector, { id: ID(8), preset: null, name: 'Karaoke set', quantity: 1 }],
    faults: [{ id: ID(5), title: 'Projector not working', status: 'open', priority: 'high', equipmentId: ID(7), asset: 'Projector', createdAt: '2026-12-29T05:00:00.000Z' }],
  });

  it('lists venues with their kind, seats, equipment, faults and prices', async () => {
    await render(wrap(<VenuesManager property={property} venues={[setup(everest), { ...annapurnaSetup, isActive: false }]} currency="NPR" actions={null} reportFault={null} />));
    const rows = page.getByRole('table', { name: 'Venues' }).getByRole('row');

    await expect.element(rows.nth(1)).toHaveTextContent(/Everest Hall.*Banquet hall · सगरमाथा हल.*Theatre 120.*Banquet 80.*15000.00.*25000.00.*20000.00/);
    await expect.element(rows.nth(2)).toHaveTextContent(/Annapurna Room.*Inactive.*Meeting room.*Projector, Karaoke set.*1 fault/);
    await expect.element(page.getByRole('button', { name: /Edit|Faults/ })).not.toBeInTheDocument();
  });

  it('asks what kind of venue first, then the layouts and equipment that kind has, and anything typed in', async () => {
    const actions = { create: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(8) } }), update: vi.fn(), setActive: vi.fn() };
    await render(wrap(<VenuesManager property={property} venues={[setup(everest)]} currency="NPR" actions={actions} reportFault={null} />));
    await page.getByRole('button', { name: 'Add venue' }).click();
    const sheet = page.getByRole('dialog');

    // Nothing but the kinds until one is chosen
    await expect.element(sheet.getByRole('heading', { name: 'What kind of venue is it?' })).toBeVisible();
    await expect.element(sheet.getByLabelText('Name', { exact: true })).not.toBeInTheDocument();

    await sheet.getByRole('button', { name: /Meeting room/ }).click();

    // A meeting room asks about a boardroom, a U and a classroom, and suggests a projector and a table
    await expect.element(sheet.getByLabelText('Name', { exact: true })).toHaveFocus();
    await expect.element(sheet.getByRole('spinbutton', { name: 'Boardroom people' })).toBeVisible();
    // The unit is read with the label but written once on screen, so copied text doesn't repeat it
    await expect.element(sheet.getByText('Boardroom', { exact: true })).toHaveTextContent(/^Boardroom$/);
    await expect.element(sheet.getByLabelText('Banquet')).not.toBeInTheDocument();
    await expect.element(sheet.getByRole('checkbox', { name: 'Projector' })).not.toBeChecked();
    await expect.element(sheet.getByRole('checkbox', { name: 'Conference table' })).toBeVisible();
    await expect.element(sheet.getByRole('checkbox', { name: 'Dance floor' })).not.toBeInTheDocument();

    await sheet.getByLabelText('Name', { exact: true }).fill('Kailash Room');
    await sheet.getByLabelText('Boardroom').fill('14');
    await sheet.getByRole('checkbox', { name: 'Projector' }).click();
    await sheet.getByRole('checkbox', { name: 'Conference table' }).click();
    await sheet.getByLabelText('How many: Conference table').fill('2');
    await sheet.getByLabelText('Another item').fill('Karaoke set');
    await userEvent.keyboard('{Enter}');

    await expect.element(sheet.getByLabelText('How many: Karaoke set')).toHaveValue(1);

    await sheet.getByLabelText('Another item').fill('karaoke SET');
    await sheet.getByRole('button', { name: 'Add', exact: true }).click();

    await expect.element(sheet.getByText('karaoke SET is already on the list.')).toBeVisible();

    // Other layouts and items are a click away
    await sheet.getByRole('button', { name: 'Show 3 more setups' }).click();

    await expect.element(sheet.getByLabelText('Banquet')).toBeVisible();

    await sheet.getByLabelText('Full day').fill('6000');
    await sheet.getByRole('button', { name: 'Add venue' }).click();
    await vi.waitFor(() => expect(actions.create).toHaveBeenCalled());

    expect(actions.create.mock.calls[0]![0].input).toEqual({
      category: 'meeting_room',
      name: 'Kailash Room',
      nameNe: null,
      capacities: { boardroom: 14 },
      halfDay: null,
      fullDay: '6000',
      evening: null,
      sort: 0,
      equipment: [
        { id: null, preset: 'projector', name: null, quantity: 1 },
        { id: null, preset: 'conference_table', name: null, quantity: 2 },
        { id: null, preset: null, name: 'Karaoke set', quantity: 1 },
      ],
    });
  });

  it('edits a venue with its items kept, and changes its kind without losing what was entered', async () => {
    const actions = { create: vi.fn(), update: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(2) } }), setActive: vi.fn() };
    await render(wrap(<VenuesManager property={property} venues={[annapurnaSetup]} currency="NPR" actions={actions} reportFault={null} />));
    await page.getByRole('button', { name: 'Edit Annapurna Room' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByRole('checkbox', { name: 'Projector' })).toBeChecked();
    await expect.element(sheet.getByText('1 fault')).toBeVisible();

    await sheet.getByRole('button', { name: 'Change the kind of venue (Meeting room)' }).click();
    await sheet.getByRole('button', { name: /Conference hall/ }).click();

    // The projector stays ticked, the boardroom seats stay
    await expect.element(sheet.getByRole('checkbox', { name: 'Projector' })).toBeChecked();
    await expect.element(sheet.getByLabelText('Boardroom')).toHaveValue(20);

    await sheet.getByRole('button', { name: 'Remove Karaoke set' }).click();
    await sheet.getByRole('button', { name: 'Save venue' }).click();
    await vi.waitFor(() => expect(actions.update).toHaveBeenCalled());

    expect(actions.update.mock.calls[0]![0].input).toMatchObject({ id: ID(2), category: 'conference_hall', capacities: { boardroom: 20 }, equipment: [projector] });
  });

  it('shows a venue\'s open faults and reports one on an item, titled from it', async () => {
    const report = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(6) } });
    await render(wrap(<VenuesManager property={property} venues={[annapurnaSetup]} currency="NPR" actions={null} reportFault={report} />));
    await page.getByRole('button', { name: 'Faults in Annapurna Room' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByRole('group', { name: 'Not fixed yet' })).toHaveTextContent(/Projector not working.*Projector · High.*Open/);
    await expect.element(sheet.getByLabelText('What\'s wrong')).toHaveValue('Projector not working');

    await sheet.getByLabelText('What isn\'t working').selectOptions('Karaoke set');

    await expect.element(sheet.getByLabelText('What\'s wrong')).toHaveValue('Karaoke set not working');

    await sheet.getByLabelText('Priority').selectOptions('Urgent');
    await sheet.getByRole('button', { name: 'Report fault' }).click();
    await vi.waitFor(() => expect(report).toHaveBeenCalled());

    expect(report.mock.calls[0]![0].input).toEqual({ roomId: null, venueId: ID(2), venueEquipmentId: ID(8), asset: 'Karaoke set', title: 'Karaoke set not working', description: '', priority: 'urgent', assignedTo: null, block: null });
    await expect.element(page.getByText('Fault reported in Annapurna Room: Karaoke set not working.')).toBeVisible();
  });
});

describe('catering, charges and terms (Unit 14.3)', () => {
  const fill = async () => {
    await page.getByLabelText('Name', { exact: true }).fill('Training by NGO X');
    await page.getByLabelText('Organisation').fill('NGO X');
    await page.getByLabelText('Contact person').fill('Sita Sharma');
    await page.getByLabelText('Expected').fill('50');
    await page.getByLabelText('Guaranteed').fill('40');
  };
  const renderForm = async (canDiscountMore = false, create = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(7), eventNo: 7, version: 1 } })) => {
    await render(wrap(<EventForm property={property} options={options} businessDate={TODAY} currency="NPR" event={null} actions={{ create, update: vi.fn() } as unknown as EventActions} canDiscountMore={canDiscountMore} />));
    return create;
  };

  it('plans a day\'s meals from the catering menu at the guaranteed plates, and opens extras for a training', async () => {
    const create = await renderForm();
    await fill();
    await page.getByRole('button', { name: 'Add meal' }).click();

    await expect.element(page.getByRole('combobox', { name: 'Meal' })).toHaveValue(lunch.id);
    await expect.element(page.getByRole('spinbutton', { name: 'Plates' })).toHaveValue(40);

    // A training opens packages and extras without asking
    await page.getByRole('button', { name: 'Add extra' }).click();
    await page.getByLabelText('Description').fill('Projector and screen');
    await page.getByLabelText('Price (NPR)', { exact: true }).fill('3000');

    // 25,000 hire + 40 × 850 lunch + 3,000 projector, then service charge 10 % and VAT 13 % on 68,200
    const breakdown = page.getByRole('table', { name: 'What it comes to' });

    await expect.element(breakdown.getByRole('row', { name: /Everest Hall/ })).toHaveTextContent(/Everest Hall.*Full day 09:00–17:00.*25,000/);
    await expect.element(breakdown.getByRole('row', { name: /Veg lunch/ })).toHaveTextContent(/Veg lunch.*40 plates × .*850.*34,000/);
    await expect.element(breakdown.getByRole('row', { name: /Projector and screen/ })).toHaveTextContent(/1 × .*3,000.*3,000/);
    await expect.element(breakdown).toHaveTextContent(/Before tax.*62,000.*Service charge 10 %.*6,200.*VAT 13 %.*8,866.*Total.*77,066/);

    await page.getByRole('button', { name: 'Create enquiry' }).click();
    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    expect(create.mock.calls[0]![0].input).toMatchObject({
      days: [{ meals: [{ menuItemId: lunch.id, plates: 40 }] }],
      lines: [{ kind: 'extra', description: 'Projector and screen', chargeCodeId: ID(8), quantity: 1, price: '3000', dates: [], discount: null }],
    });
  });

  it('prices a package per person per day, and warns the front desk of a discount over its limit', async () => {
    await renderForm();
    await fill();
    await page.getByRole('button', { name: 'Add package' }).click();
    await page.getByLabelText('Description').fill('Hall, lunch and tea');
    await page.getByLabelText('Per person per day (NPR)').fill('1500');
    await page.getByRole('combobox', { name: 'Discount' }).last().selectOptions('Percentage');
    await page.getByLabelText('Percent', { exact: true }).first().fill('15');

    // 40 guaranteed × 1 day × 1,500, less 15 %, on top of the hall
    await expect.element(page.getByRole('table', { name: 'What it comes to' }).getByRole('row', { name: /Hall, lunch and tea/ })).toHaveTextContent(/40 people × 1 day × .*1,500.*Less discount.*60,000[^-\n\r\u2028\u2029]*-.*9,000/);

    await expect.element(page.getByRole('status').filter({ hasText: 'front desk limit' })).toHaveTextContent('Above the front desk limit of 10 %. A manager has to save this discount.');
  });

  it('lets a manager give it, and says it is recorded', async () => {
    await renderForm(true);
    await fill();
    await page.getByRole('combobox', { name: 'Discount' }).last().selectOptions('Percentage');
    await page.getByLabelText('Percent', { exact: true }).first().fill('15');

    await expect.element(page.getByText('Above the front desk limit of 10 %. You can give it; it is recorded with its reason.')).toBeVisible();
  });

  it('says why a save over the limit was refused', async () => {
    const create = vi.fn().mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'x', fieldErrors: { discount: ['over_limit'], limit: ['10'] } } });
    await renderForm(false, create);
    await fill();
    await page.getByRole('button', { name: 'Create enquiry' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('The discounts are above the front desk limit of 10 %. Ask a manager to give them.');
  });

  it('saves the property\'s event terms', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<EventTermsForm property={property} terms={options.terms} currency="NPR" save={save} />));
    await page.getByRole('textbox', { name: 'Front desk discount limit %' }).fill('12.5');
    await page.getByRole('spinbutton', { name: 'Free cancellation days' }).fill('14');
    await page.getByRole('button', { name: 'Save terms' }).click();
    await vi.waitFor(() => expect(save).toHaveBeenCalled());

    expect(save.mock.calls[0]![0].input).toEqual({ discountLimit: '12.5', freeCancelDays: 14, cancelFee: { kind: 'percent', value: '25' } });

    await expect.element(page.getByText('Event terms saved.')).toBeVisible();
  });
});

describe('estimate, closing and cancelling (Unit 14.3)', () => {
  const day = { date: '2026-12-05', expected: 50, guaranteed: 40, actual: null, sessions: [], meals: [{ id: ID(1), menuItemId: lunch.id, name: 'Veg lunch', price: '850.00', time: '13:00', plates: 40, served: null, note: null, status: 'pending' as const }] };
  const event: EventDetail = {
    id: ID(3),
    eventNo: 3,
    version: 6,
    status: 'confirmed',
    optionDate: null,
    optionExpired: false,
    statusReason: null,
    warnings: [],
    billing: {
      items: [
        { ref: 'session:1', kind: 'session', description: 'Everest Hall · 2026-12-05', date: '2026-12-05', quantity: 1, unitPrice: '25000.00', gross: '25000.00', discount: '0.00', net: '25000.00', uncoded: false },
        { ref: 'meal:1', kind: 'meal', description: 'Veg lunch · 2026-12-05', date: '2026-12-05', quantity: 40, unitPrice: '850.00', gross: '34000.00', discount: '3400.00', net: '30600.00', uncoded: false },
      ],
      gross: '59000.00',
      discount: '3400.00',
      net: '55600.00',
      taxes: [{ name: 'Service charge', rateBps: 1000, amount: '5560.00' }, { name: 'VAT', rateBps: 1300, amount: '7950.80' }],
      tax: '13510.80',
      total: '69110.80',
      uncoded: 0,
      discountLimitBps: 1000,
      overLimit: false,
    },
    account: { folioId: ID(4), paid: '20000.00', balance: '-20000.00' },
    cancellation: { freeUntil: '2026-11-28', isDefault: true, feeNow: '13900.00', waivedReason: null },
    lastDay: '2026-12-05',
    closedAt: null,
    attendees: [],
    group: null,
    fields: { name: 'Training', type: 'training', companyAccountId: null, organiserName: 'NGO X', organiserPan: null, contactName: 'Sita', contactPhone: null, contactEmail: null, notes: null, specialRequests: null, days: [day], lines: [], discount: null, freeCancelUntil: null, cancelFee: { kind: 'percent', value: '25' } },
  };

  it('adds up the estimate with service charge and VAT, beside the account and its advance', async () => {
    await render(wrap(<EventEstimate event={event} propertySlug="pokhara" currency="NPR" canOpenAccount />));
    const table = page.getByRole('table', { name: 'Estimate' });

    await expect.element(table.getByRole('row').nth(2)).toHaveTextContent(/Meal · Veg lunch.*40.*850.00.*3,400.00.*30,600.00/);
    await expect.element(table).toHaveTextContent(/Service charge 10 %.*5,560.*VAT 13 %.*7,950.80.*Total.*69,110.80/);
    await expect.element(page.getByRole('complementary', { name: 'Event account' })).toHaveTextContent(/Advances paid.*20,000.*In credit.*20,000/);
    await expect.element(page.getByRole('link', { name: 'Open the account' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${ID(4)}`);
  });

  it('prints a quotation with every charge, how many and at what rate, the taxes, the advance and the terms', async () => {
    const seller = { name: 'Hotel Pokhara', address: 'Lakeside, Pokhara', taxId: '609876543', taxIdKind: 'pan' as const };
    await render(wrap(<EventQuotation event={event} venues={[everest]} calendar="gregorian" currency="NPR" seller={seller} branding={{ logoDataUri: null, primaryColor: null, footer: 'Thank you' }} issued="2026-11-20" />));
    const table = page.getByRole('table', { name: 'Quotation' });

    await expect.element(page.getByRole('heading', { name: 'Quotation' })).toBeVisible();
    await expect.element(page.getByText('PAN 609876543')).toBeVisible();
    await expect.element(table.getByRole('row').nth(1)).toHaveTextContent(/Hire · Everest Hall.*1 hire.*25,000.*25,000/);
    await expect.element(table.getByRole('row').nth(2)).toHaveTextContent(/Meal · Veg lunch.*40 plates.*850.*3,400.*30,600/);
    await expect.element(page.getByText(/Service charge 10 %/)).toBeVisible();
    await expect.element(page.getByRole('definition').filter({ hasText: '69,110.80' })).toBeVisible();
    await expect.element(page.getByText('Advance paid')).toBeVisible();
    await expect.element(page.getByText(/Free cancellation until .*the cancellation fee is 25 % of the amount before tax/)).toBeVisible();
    await expect.element(page.getByText(/not a tax invoice/)).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
  });

  it('closes on the actuals and plates served, starting from what was guaranteed and planned', async () => {
    const close = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<EventStatusBar property={property} event={event} businessDate={TODAY} currency="NPR" setStatus={vi.fn()} close={close} canWaive={false} />));
    await page.getByRole('button', { name: 'Close event' }).click();

    await expect.element(page.getByLabelText('Actual')).toHaveValue(40);

    await page.getByLabelText('Actual').fill('45');
    await page.getByLabelText('Plates served: Veg lunch at 13:00').fill('38');
    await page.getByRole('button', { name: 'Close and post charges' }).click();
    await vi.waitFor(() => expect(close).toHaveBeenCalled());

    expect(close.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 6, days: [{ date: '2026-12-05', actual: 45 }], meals: [{ id: ID(1), served: 38 }] });
  });

  it('cannot be closed before its last day', async () => {
    await render(wrap(<EventStatusBar property={property} event={{ ...event, lastDay: '2026-12-09' }} businessDate={TODAY} currency="NPR" setStatus={vi.fn()} close={vi.fn()} canWaive={false} />));

    await expect.element(page.getByText('Closes on or after 9 Dec 2026')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Close event' })).not.toBeInTheDocument();
  });

  it('shows the late cancellation fee, and lets a manager waive it with a reason', async () => {
    const setStatus = vi.fn().mockResolvedValue({ ok: true, data: { cancelFee: null } });
    await render(wrap(<EventStatusBar property={property} event={event} businessDate={TODAY} currency="NPR" setStatus={setStatus} close={null} canWaive />));
    await page.getByRole('button', { name: 'Cancel event' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet).toHaveTextContent(/free cancellation date \(28 Nov 2026\) has passed.*13,900/);

    await page.getByLabelText('Reason', { exact: true }).fill('Funding fell through');
    await page.getByLabelText('Waive the cancellation fee').click();
    await page.getByLabelText('Why it is waived').fill('Long-standing client');
    await sheet.getByRole('button', { name: 'Cancel event' }).click();
    await vi.waitFor(() => expect(setStatus).toHaveBeenCalled());

    expect(setStatus.mock.calls[0]![0].input).toEqual({ id: ID(3), version: 6, status: 'cancelled', reason: 'Funding fell through', waiveFeeReason: 'Long-standing client' });
  });
});

describe('guest list, group block and paperwork (Unit 14.4)', () => {
  const day = { date: '2026-12-09', expected: 55, guaranteed: 50, actual: null, sessions: [{ venueId: everest.id, slot: 'full_day' as const, start: '09:00', end: '17:00', layout: 'classroom' as const, price: '20000.00', equipment: [] }], meals: [{ id: ID(1), menuItemId: lunch.id, name: 'Veg lunch buffet', price: '850.00', time: '12:30', plates: 50, served: null, note: '10 without onion', status: 'pending' as const }] };
  const event: EventDetail = {
    id: ID(3),
    eventNo: 14,
    version: 2,
    status: 'confirmed',
    optionDate: null,
    optionExpired: false,
    statusReason: null,
    warnings: [],
    billing,
    account: { folioId: ID(4), paid: '0.00', balance: '0.00' },
    cancellation: { freeUntil: null, isDefault: true, feeNow: '0.00', waivedReason: null },
    lastDay: day.date,
    closedAt: null,
    attendees: [{ name: 'Sita Sharma', organisation: 'NGO X', phone: '9800000001', email: null }, { name: 'Ram Thapa', organisation: null, phone: null, email: null }],
    group: null,
    fields: { name: 'Training by NGO X', type: 'training', companyAccountId: null, organiserName: 'NGO X', organiserPan: null, contactName: 'Sita', contactPhone: '9800000001', contactEmail: null, notes: null, specialRequests: 'Stage on the left', days: [day], lines: [{ kind: 'extra', description: 'Projector', chargeCodeId: ID(8), quantity: 1, price: '2000.00', dates: [], discount: null }], discount: null, freeCancelUntil: null, cancelFee: { kind: 'percent', value: '25' } },
  };

  it('lists the guests, saves the list as typed, and uploads a file', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: { attendees: 3 } });
    const upload = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { file: ['invalid_rows'], rows: ['3', '7'], count: ['2'] } } });
    await render(wrap(<AttendeesSection property={property} eventId={event.id} attendees={event.attendees} actions={{ save, import: upload }} />));
    const rows = page.getByRole('table', { name: 'Guest list' }).getByRole('row');

    await expect.element(rows).toHaveLength(3);
    await expect.element(rows.nth(1)).toHaveTextContent(/1.*Sita Sharma.*NGO X.*9800000001/);

    await page.getByRole('button', { name: 'Edit the list' }).click();
    await page.getByRole('button', { name: 'Add name' }).click();

    await expect.element(page.getByLabelText('Name 3', { exact: true })).toHaveFocus();

    await page.getByLabelText('Name 3', { exact: true }).fill('Gita Rai');
    await page.getByRole('button', { name: 'Save 3 names' }).click();
    await vi.waitFor(() => expect(save).toHaveBeenCalled());

    expect(save.mock.calls[0]![0].input).toEqual({ eventId: event.id, attendees: [
      { name: 'Sita Sharma', organisation: 'NGO X', phone: '9800000001', email: null },
      { name: 'Ram Thapa', organisation: null, phone: null, email: null },
      { name: 'Gita Rai', organisation: null, phone: null, email: null },
    ] });

    await page.getByLabelText('Upload CSV or Excel', { exact: true }).upload(new File(['Name\nA\n'], 'guests.csv', { type: 'text/csv' }));
    await vi.waitFor(() => expect(upload).toHaveBeenCalled());

    expect(upload.mock.calls[0]![0].input).toMatchObject({ eventId: event.id, fileName: 'guests.csv', format: 'csv', data: btoa('Name\nA\n') });

    await expect.element(page.getByRole('alert')).toHaveTextContent('2 rows have no name, or an email that isn\'t valid (rows 3, 7). Fix them and upload again.');
  });

  it('links an open group block, or starts one from the event', async () => {
    const link = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<GroupLinkSection property={property} event={event} choices={[{ id: ID(6), name: 'NGO X trainees', arrival: '2026-12-08', departure: '2026-12-10' }]} link={link} canStart canOpen />));

    await expect.element(page.getByRole('combobox', { name: 'Group block' })).toHaveTextContent('NGO X trainees · 8 Dec 2026 – 10 Dec 2026');
    await expect.element(page.getByRole('link', { name: 'Start a group block' })).toHaveAttribute('href', `/dashboard/pokhara/groups?event=${event.id}`);

    await page.getByRole('button', { name: 'Link', exact: true }).click();
    await vi.waitFor(() => expect(link).toHaveBeenCalled());

    expect(link.mock.calls[0]![0].input).toEqual({ id: event.id, groupBlockId: ID(6) });
  });

  it('shows the linked block with a way to its page', async () => {
    await render(wrap(<GroupLinkSection property={property} event={{ ...event, group: { id: ID(6), name: 'NGO X trainees', arrival: '2026-12-08', departure: '2026-12-10', status: 'open' } }} choices={[]} link={vi.fn()} canStart canOpen />));

    await expect.element(page.getByRole('link', { name: 'NGO X trainees' })).toHaveAttribute('href', `/dashboard/pokhara/groups/${ID(6)}`);
    await expect.element(page.getByRole('button', { name: 'Unlink' })).toBeVisible();
  });

  it('prints the order sheet with each day\'s sessions and meals, and an attendance sheet to sign', async () => {
    await render(wrap(<EventOrderSheet hotel="Hotel Pokhara" calendar="gregorian" event={event} venues={[everest]} />));

    await expect.element(page.getByRole('heading', { name: 'Event order sheet' })).toBeVisible();
    await expect.element(page.getByRole('table', { name: 'Sessions' })).toHaveTextContent(/09:00–17:00.*Everest Hall.*Classroom/);
    await expect.element(page.getByRole('table', { name: /Meals on/ })).toHaveTextContent(/12:30.*Veg lunch buffet.*50.*10 without onion/);
    await expect.element(page.getByText('Stage on the left')).toBeVisible();
    await expect.element(page.getByText(/Extra · Projector/)).toBeVisible();
  });

  it('prints one attendance page a day with a signature column', async () => {
    await render(wrap(<AttendanceSheet hotel="Hotel Pokhara" calendar="gregorian" event={event} venues={[everest]} />));
    const table = page.getByRole('table', { name: 'Attendance sheet' });

    await expect.element(table.getByRole('columnheader', { name: 'Signature' })).toBeVisible();
    await expect.element(table.getByRole('row')).toHaveLength(3);
    await expect.element(table.getByRole('row').nth(1)).toHaveTextContent(/1.*Sita Sharma.*NGO X/);
  });
});
