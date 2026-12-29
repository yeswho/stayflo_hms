import type { Consolidation, FxSetup } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FxRates } from './FxRates';
import { GroupReport } from './GroupReport';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });

// The integration test's figures: Kathmandu in NPR, Delhi in INR at 1.605, Bangkok without a rate
const report: Consolidation = {
  reportingCurrency: 'NPR',
  from: '2026-12-01',
  to: '2026-12-07',
  missing: [{ propertyId: ID(3), name: 'Hotel Bangkok', currency: 'THB' }],
  revenue: {
    rows: [
      { propertyId: ID(1), name: 'Hotel Kathmandu', currency: 'NPR', netMinor: '1000000', taxMinor: '130000', totalMinor: '1130000', rate: '1.000000', groupNetMinor: '1000000', groupTaxMinor: '130000', groupTotalMinor: '1130000' },
      { propertyId: ID(2), name: 'Hotel Delhi', currency: 'INR', netMinor: '500000', taxMinor: '90000', totalMinor: '590000', rate: '1.605000', groupNetMinor: '802500', groupTaxMinor: '144450', groupTotalMinor: '946950' },
    ],
    netMinor: '1802500',
    taxMinor: '274450',
    totalMinor: '2076950',
  },
  occupancy: {
    rows: [
      { propertyId: ID(1), name: 'Hotel Kathmandu', currency: 'NPR', roomsAvailable: 10, roomsSold: 6, occupancyBps: 6000, roomRevenueMinor: '3000000', rate: '1.000000', groupRoomRevenueMinor: '3000000' },
      { propertyId: ID(2), name: 'Hotel Delhi', currency: 'INR', roomsAvailable: 20, roomsSold: 10, occupancyBps: 5000, roomRevenueMinor: '4000000', rate: '1.605000', groupRoomRevenueMinor: '6420000' },
    ],
    roomsAvailable: 30,
    roomsSold: 16,
    occupancyBps: 5333,
    roomRevenueMinor: '9420000',
    adrMinor: '588750',
    revparMinor: '314000',
  },
  trialBalance: {
    rows: [
      { code: '1100', name: 'Guest ledger', type: 'asset', debitMinor: '2269880', creditMinor: '0' },
      { code: '2100', name: 'VAT payable', type: 'liability', debitMinor: '0', creditMinor: '130000' },
      { code: '4300', name: 'Other revenue', type: 'revenue', debitMinor: '0', creditMinor: '1960500' },
    ],
    translationMinor: '-5500',
    debitMinor: '2269880',
    creditMinor: '2269880',
  },
} as Consolidation;

const setup: FxSetup = {
  reportingCurrency: 'NPR',
  nrbFeed: false,
  currencies: ['INR', 'NPR', 'THB'],
  rates: [
    { id: ID(11), rateDate: '2026-12-03', baseCurrency: 'INR', quoteCurrency: 'NPR', rate: '1.61', source: 'manual' },
    { id: ID(12), rateDate: '2026-12-02', baseCurrency: 'INR', quoteCurrency: 'NPR', rate: '1.60075', source: 'nrb' },
  ],
  today: '2026-12-07',
};
const actions = () => ({ saveSettings: ok({ backfill: true }), saveRate: ok({ id: ID(13) }), deleteRate: ok(), fetchNrb: ok() });

describe('group reports (Unit 11.4)', () => {
  it('shows each property converted with its rate, the group totals, and a balanced trial balance', async () => {
    await render(wrap(<GroupReport report={report} canManageRates />));

    await expect.element(page.getByText('One property has no exchange rate into NPR', { exact: false })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Add a rate' })).toHaveAttribute('href', '/dashboard/consolidation/rates');
    await expect.element(page.getByText('1.605000').first()).toBeInTheDocument();
    await expect.element(page.getByText('53.33%').first()).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Translation difference', exact: false })).toBeVisible();
    // Translation of −55.00 sits on the credit side
    await expect.element(page.getByRole('row').filter({ hasText: 'Translation difference' })).toHaveTextContent(/55\.00/);
  });

  it('asks someone without the rates page to have a rate added', async () => {
    await render(wrap(<GroupReport report={report} canManageRates={false} />));

    await expect.element(page.getByText('Ask the group owner to add a rate.')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Exchange rates' })).not.toBeInTheDocument();
  });
});

describe('exchange rates (Unit 11.4)', () => {
  it('saves the reporting currency and the NRB feed, and says the backfill is coming', async () => {
    const a = actions();
    await render(wrap(<FxRates setup={setup} actions={a} />));

    await page.getByRole('checkbox', { name: 'Fetch Nepal Rastra Bank\'s rates every day', exact: false }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();

    await vi.waitFor(() => expect(a.saveSettings).toHaveBeenCalledWith({ input: { reportingCurrency: 'NPR', nrbFeed: true } }));

    await expect.element(page.getByText('The last 31 days of NRB rates are on their way.', { exact: false })).toBeVisible();
  });

  it('adds a rate in a sheet, starting on the group\'s other currency into the reporting one', async () => {
    const a = actions();
    await render(wrap(<FxRates setup={setup} actions={a} />));

    await expect.element(page.getByText('NRB', { exact: true })).toBeInTheDocument();

    await page.getByRole('button', { name: 'Add rate' }).click();

    await expect.element(page.getByLabelText('From')).toHaveValue('INR');
    await expect.element(page.getByLabelText('Into')).toHaveValue('NPR');

    await page.getByLabelText(/^Rate\*?$/).fill('1.6125');
    await page.getByRole('button', { name: 'Save rate' }).click();

    await vi.waitFor(() => expect(a.saveRate).toHaveBeenCalledWith({ input: { rateDate: '2026-12-07', baseCurrency: 'INR', quoteCurrency: 'NPR', rate: '1.6125' } }));

    await expect.element(page.getByText('Rate saved.')).toBeVisible();
  });

  it('explains a day that already has the pair the other way round', async () => {
    const a = { ...actions(), saveRate: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { baseCurrency: ['reverse_exists'] } } }) };
    await render(wrap(<FxRates setup={setup} actions={a} />));

    await page.getByRole('button', { name: 'Add rate' }).click();
    await page.getByLabelText(/^Rate\*?$/).fill('0.62');
    await page.getByRole('button', { name: 'Save rate' }).click();

    await expect.element(page.getByText('This day already has this pair the other way round.', { exact: false })).toBeVisible();
  });

  it('removes a rate and fetches the last week from NRB', async () => {
    const a = actions();
    await render(wrap(<FxRates setup={setup} actions={a} />));

    await page.getByRole('button', { name: 'Remove the INR → NPR rate of', exact: false }).first().click();
    await vi.waitFor(() => expect(a.deleteRate).toHaveBeenCalledWith({ input: { id: ID(11) } }));

    await page.getByRole('button', { name: 'Fetch NRB rates' }).click();
    await vi.waitFor(() => expect(a.fetchNrb).toHaveBeenCalledWith(expect.objectContaining({ input: { from: '2026-12-01', to: '2026-12-07' } })));
  });
});
