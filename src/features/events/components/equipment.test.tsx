import type { EventCostsView, EventFormOptions, VenueView } from '../queries';
import type { EventActions } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { EquipmentManager } from './EquipmentManager';
import { EventCosts } from './EventCosts';
import { EventForm } from './EventForm';
import { EventWarnings } from './EventWarnings';
import '@/styles/global.css';

// Shared event equipment and event costs on screen (Unit 15.6, FR-28.6): set up under Settings → Venues,
// booked by a session with what is free at that time, the warning, and an event's costs and margin; Nepali.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const TODAY = '2026-12-07';
const hall: VenueView = { id: ID(1), category: 'conference_hall', name: 'Everest Hall', nameNe: null, capacities: { theatre: 100 }, halfDay: null, fullDay: '25000.00', evening: null, isActive: true, sort: 1 };
const options: EventFormOptions = {
  venues: [hall],
  companies: [],
  catering: [],
  chargeCodes: [],
  defaultCodes: { package: null, extra: null, other: null },
  terms: { discountLimitBps: 1000, freeCancelDays: 7, cancelFee: { kind: 'percent', value: '25' } },
  hallCode: null,
  taxes: {},
  equipment: [
    { id: ID(10), name: 'Projector', nameNe: 'प्रोजेक्टर', quantity: 2, isActive: true },
    { id: ID(11), name: 'Microphone', nameNe: null, quantity: 4, isActive: true },
  ],
  // Another event has one projector 10:00–12:00 (Kathmandu) on the day
  bookings: [{ itemId: ID(10), startsAt: '2026-12-07T04:15:00.000Z', endsAt: '2026-12-07T06:15:00.000Z', quantity: 1, held: true, eventNo: 7, eventName: 'Bank training' }],
  timezone: 'Asia/Kathmandu',
};

describe('shared equipment (Unit 15.6)', () => {
  it('lists what the hotel owns and adds an item', async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(12) } });
    await render(wrap(<EquipmentManager property={property} items={[{ ...options.equipment[0]!, upcoming: 3 }]} actions={{ create, update: vi.fn(), setActive: vi.fn() }} />));

    await expect.element(page.getByRole('row', { name: /Projector/ })).toHaveTextContent('Projectorप्रोजेक्टर23');

    await page.getByRole('button', { name: 'Add equipment' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox').first().fill('Round table');
    await page.getByLabelText('How many the hotel owns').fill('12');
    await dialog.getByRole('button', { name: 'Add equipment' }).click();

    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());

    expect(create.mock.calls[0]![0].input).toEqual({ name: 'Round table', nameNe: null, quantity: 12 });
  });

  it('books equipment on a session, showing what is free at that time, and sends it', async () => {
    const create = vi.fn().mockResolvedValue({ ok: true, data: { id: ID(20) } });
    await render(wrap(<EventForm property={property} options={options} businessDate={TODAY} currency="NPR" event={null} actions={{ create, update: vi.fn() } as unknown as EventActions} />));

    await page.getByRole('combobox', { name: 'Add equipment…' }).selectOptions(ID(10));

    // 09:00–17:00 overlaps the other event's projector: 1 of 2 free
    await expect.element(page.getByText('1 of 2 free')).toBeVisible();

    await page.getByRole('textbox', { name: 'Projector' }).fill('2');

    await expect.element(page.getByText('Only 1 of 2 free: event 7 has the rest')).toBeVisible();

    await page.getByLabelText('Name', { exact: true }).fill('Workshop');
    await page.getByLabelText('Organisation').fill('NGO X');
    await page.getByLabelText('Contact person').fill('Sita Sharma');
    await page.getByLabelText('Expected').fill('20');
    await page.getByLabelText('Guaranteed').fill('20');
    await page.getByRole('button', { name: 'Create enquiry' }).click();

    await vi.waitFor(() => expect(create).toHaveBeenCalled());

    expect(create.mock.calls[0]![0].input.days[0].sessions[0].equipment).toEqual([{ itemId: ID(10), quantity: 2 }]);
  });

  it('warns when more is booked at once than the hotel owns, in Nepali too', async () => {
    const warning = { kind: 'equipment' as const, date: '2026-12-09', item: 'Projector', itemNe: 'प्रोजेक्टर', owned: 1, booked: 2, events: [{ eventNo: 3, eventName: 'Training A', status: 'enquiry' as const }] };
    const { unmount } = await render(wrap(<EventWarnings warnings={[warning]} />));

    await expect.element(page.getByText('Projector on 9 Dec 2026: 2 booked at once, but the hotel owns 1. Also booked by event 3 (Training A).')).toBeVisible();

    await unmount();
    await render(wrap(<EventWarnings warnings={[warning]} />, 'ne'));

    await expect.element(page.getByText(/प्रोजेक्टर/)).toBeVisible();
  });

  it('shows an event\'s costs and margin', async () => {
    const costs: EventCostsView = {
      items: [{ source: 'expense', id: ID(30), date: '2026-12-09', description: 'Flowers for the stage', payee: 'Phool Bazar', amount: '1000.00' }],
      total: '1000.00',
      revenue: '10000.00',
      estimated: true,
      margin: '9000.00',
      marginBps: 9000,
    };
    await render(wrap(<EventCosts costs={costs} currency="NPR" />));

    await expect.element(page.getByText('Charges before tax (estimate)')).toBeVisible();
    await expect.element(page.getByText('NPR 9,000.00')).toBeVisible();
    await expect.element(page.getByText('90%')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Flowers/ })).toHaveTextContent('Phool Bazar');
  });
});
