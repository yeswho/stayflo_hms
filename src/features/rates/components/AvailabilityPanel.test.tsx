import type { AvailabilityResult } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { AvailabilityPanel } from './AvailabilityPanel';

const DLX = '00000000-0000-4000-8000-0000000000d1';
const STE = '00000000-0000-4000-8000-0000000000e1';
const BAR = '00000000-0000-4000-8000-0000000000b1';
const CORP = '00000000-0000-4000-8000-0000000000b2';
const night = (date: string, room: bigint, extras = 0n) => ({ night: date, roomMinor: room, extrasMinor: extras, totalMinor: room + extras });

const result: AvailabilityResult = {
  ok: true,
  nights: 2,
  currency: 'NPR',
  types: [
    {
      id: DLX,
      code: 'DLX',
      name: 'Deluxe Double',
      maxOccupancy: 3,
      remaining: 2,
      overbooking: false,
      plans: [
        { id: BAR, code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false, quote: {
          ok: true,
          nights: [night('2026-12-08', 10_000_00n, 1_500_00n), night('2026-12-09', 12_000_00n, 1_500_00n)],
          subtotalMinor: 25_000_00n,
          taxes: [],
          totalMinor: 25_000_00n,
        } },
        { id: CORP, code: 'CORP', name: 'Corporate', mealPlan: 'EP', taxInclusive: false, quote: {
          ok: false,
          problems: [
            { reason: 'min_los', value: 3, night: '2026-12-08' },
            { reason: 'stop_sell', night: '2026-12-08' },
            { reason: 'stop_sell', night: '2026-12-09' },
          ],
          nights: [],
        } },
      ],
    },
    {
      id: STE,
      code: 'STE',
      name: 'Himalayan Suite',
      maxOccupancy: 2,
      remaining: 0,
      overbooking: false,
      plans: [
        { id: BAR, code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false, quote: {
          ok: true,
          nights: [night('2026-12-08', 20_000_00n), night('2026-12-09', 20_000_00n)],
          subtotalMinor: 40_000_00n,
          taxes: [],
          totalMinor: 40_000_00n,
        } },
      ],
    },
  ],
};

async function renderPanel(props: Partial<Parameters<typeof AvailabilityPanel>[0]> = {}) {
  const onSearch = vi.fn();
  const screen = await render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AvailabilityPanel
        query={{ arrival: '2026-12-08', departure: '2026-12-10', adults: '3', children: '0' }}
        result={result}
        businessDate="2026-12-08"
        horizonEnd="2028-12-06"
        calendar="nepal"
        onSearch={onSearch}
        empty={<p>Nothing to quote</p>}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return { screen, onSearch };
}

describe('AvailabilityPanel', () => {
  it('shows rooms left, totals and average per night, sold-out types, and why a plan can\'t be sold', async () => {
    await renderPanel();

    await expect.element(page.getByText('2 left')).toBeInTheDocument();
    await expect.element(page.getByText('Sold out')).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: '25,000', exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: '12,500', exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('Minimum stay 3 nights arriving 8 Dec 2026')).toBeInTheDocument();
    // Stop-sell nights are grouped into one line
    await expect.element(page.getByText('Not for sale: 8 Dec 2026, 9 Dec 2026')).toBeInTheDocument();
    await expect.element(page.getByText('22 Mangsir 2083')).toBeInTheDocument();
  });

  it('opens a plan\'s nightly breakdown with extras and the tax note', async () => {
    await renderPanel();

    await page.getByRole('button', { name: 'Nights DLX BAR' }).click();

    await expect.element(page.getByRole('button', { name: 'Nights DLX BAR' })).toHaveAttribute('aria-expanded', 'true');

    const detail = page.getByRole('table', { name: 'Nightly prices for DLX on BAR' });

    await expect.element(detail.getByRole('row', { name: /9 Dec 2026/ })).toHaveTextContent('12,0001,50013,500');
    await expect.element(page.getByText('No taxes set up yet.')).toBeInTheDocument();
  });

  it('validates the search before handing it to the host', async () => {
    const { onSearch } = await renderPanel();

    await page.getByLabelText('Departure').fill('2026-12-08');
    await page.getByLabelText('Adults').fill('0');
    await page.getByRole('button', { name: 'Search' }).click();

    await expect.element(page.getByText('Choose a departure after the arrival.')).toBeInTheDocument();
    await expect.element(page.getByText('1 to 20 adults.')).toBeInTheDocument();
    expect(onSearch).not.toHaveBeenCalled();

    await page.getByLabelText('Departure').fill('2026-12-11');
    await page.getByLabelText('Adults').fill('2');
    await userEvent.keyboard('{Enter}');

    expect(onSearch).toHaveBeenCalledWith({ arrival: '2026-12-08', departure: '2026-12-11', adults: '2', children: '0' });
  });

  it('offers only sellable, available offers for selection', async () => {
    const onSelect = vi.fn();
    await renderPanel({ onSelect });

    await page.getByRole('button', { name: 'Select DLX BAR' }).click();

    expect(onSelect).toHaveBeenCalledWith({ roomTypeId: DLX, ratePlanId: BAR });
    await expect.element(page.getByRole('button', { name: 'Select DLX CORP' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Select STE BAR' })).not.toBeInTheDocument();
  });

  it('explains a refused search and shows the host\'s empty state', async () => {
    const { screen } = await renderPanel({ result: { ok: false, reason: 'past', date: '2026-12-08' } });

    await expect.element(page.getByText('Arrival can\'t be before the business date, 8 Dec 2026.')).toBeInTheDocument();

    await screen.rerender(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AvailabilityPanel
          query={{ arrival: '2026-12-08', departure: '2026-12-09', adults: '2', children: '0' }}
          result={{ ok: true, nights: 1, currency: 'NPR', types: [] }}
          businessDate="2026-12-08"
          horizonEnd="2028-12-06"
          calendar="nepal"
          onSearch={vi.fn()}
          empty={<p>Nothing to quote</p>}
        />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByText('Nothing to quote')).toBeInTheDocument();
  });

  it('says why nothing can be booked when the plans have no prices for the nights', async () => {
    const unpriced = (id: string, code: string) => ({ id, code, name: code, mealPlan: 'EP' as const, taxInclusive: false, quote: {
      ok: false as const,
      problems: [{ reason: 'no_price' as const, night: '2026-12-08' }, { reason: 'no_price' as const, night: '2026-12-09' }],
      nights: [],
    } });
    await renderPanel({
      result: { ok: true, nights: 2, currency: 'NPR', types: [{ ...result.types[0]!, plans: [unpriced(BAR, 'BAR'), unpriced(CORP, 'CORP')] }] },
      unpriced: <p>Set prices first</p>,
      onSelect: vi.fn(),
    });

    await expect.element(page.getByText('Set prices first')).toBeInTheDocument();
    await expect.element(page.getByText('DLX', { exact: true })).toBeInTheDocument();
    expect(page.getByRole('button', { name: /^Select/ }).elements()).toHaveLength(0);
  });

  it('keeps the notice away while any plan can be sold', async () => {
    await renderPanel({ unpriced: <p>Set prices first</p> });

    await expect.element(page.getByText('Deluxe Double')).toBeInTheDocument();
    expect(page.getByText('Set prices first').elements()).toHaveLength(0);
  });
});
