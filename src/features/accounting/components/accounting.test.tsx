import type { AccountingSetup } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { AccountingSettings } from './AccountingSettings';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const actions = () => ({
  seed: ok({ seeded: true }),
  createAccount: ok(),
  updateAccount: ok(),
  createChargeCode: ok(),
  updateChargeCode: ok(),
  createTaxCode: ok(),
  updateTaxCode: ok(),
  changeTaxRate: ok(),
});
const setup: AccountingSetup = {
  accounts: [
    { id: ID(1), code: '1100', name: 'Guest ledger', type: 'asset', systemKey: 'guest_ledger', isActive: true },
    { id: ID(2), code: '2100', name: 'VAT payable', type: 'liability', systemKey: null, isActive: true },
    { id: ID(3), code: '2110', name: 'Service charge payable', type: 'liability', systemKey: null, isActive: true },
    { id: ID(4), code: '4000', name: 'Room revenue', type: 'revenue', systemKey: null, isActive: true },
    { id: ID(5), code: '4300', name: 'Other revenue', type: 'revenue', systemKey: null, isActive: true },
    { id: ID(6), code: '4900', name: 'Old revenue', type: 'revenue', systemKey: null, isActive: false },
  ],
  chargeCodes: [
    { id: ID(10), code: 'ROOM', name: 'Room', category: 'room', revenueAccountId: ID(4), systemKey: 'room', isActive: true, taxes: [{ code: 'SC', slabMinMinor: null, slabMaxMinor: null }, { code: 'VAT', slabMinMinor: null, slabMaxMinor: null }] },
    { id: ID(11), code: 'SPA', name: 'Spa', category: 'misc', revenueAccountId: ID(5), systemKey: null, isActive: true, taxes: [{ code: 'VAT', slabMinMinor: '500000', slabMaxMinor: null }] },
  ],
  taxCodes: [
    { code: 'SC', name: 'Service charge', accountId: ID(3), versions: [{ id: ID(20), kind: 'percent', rateBps: 1000, amountMinor: null, inclusive: false, compoundOrder: 1, validFrom: null, validTo: null }] },
    {
      code: 'VAT',
      name: 'VAT',
      accountId: ID(2),
      versions: [
        { id: ID(21), kind: 'percent', rateBps: 1300, amountMinor: null, inclusive: false, compoundOrder: 2, validFrom: null, validTo: '2026-12-10' },
        { id: ID(22), kind: 'percent', rateBps: 1500, amountMinor: null, inclusive: false, compoundOrder: 2, validFrom: '2026-12-10', validTo: null },
      ],
    },
    { code: 'TOUR', name: 'Tourism fee', accountId: ID(2), versions: [{ id: ID(23), kind: 'fixed_per_person', rateBps: null, amountMinor: '10000', inclusive: true, compoundOrder: 1, validFrom: null, validTo: null }] },
  ],
};
const settings = (props: { setup?: AccountingSetup; actions?: ReturnType<typeof actions> | null }) => wrap(
  <AccountingSettings setup={props.setup ?? setup} property={property} currency="NPR" businessDate="2026-12-07" actions={props.actions === null ? undefined : props.actions ?? actions()} />,
);

describe('AccountingSettings (Unit 4.1)', () => {
  it('offers the standard setup to a property without one', async () => {
    const calls = actions();
    await render(settings({ setup: { accounts: [], chargeCodes: [], taxCodes: [] }, actions: calls }));
    await page.getByRole('button', { name: 'Add the standard setup' }).click();

    expect(calls.seed).toHaveBeenCalledWith(expect.objectContaining({ input: {} }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Standard setup added. Quotes now include taxes.');
  });

  it('shows charge codes with their taxes and slabs, taxes with today\'s rate and the next one, and account roles', async () => {
    await render(settings({}));

    const room = page.getByRole('row', { name: /Room nights/ });

    await expect.element(room.getByText('SC', { exact: true })).toBeVisible();
    await expect.element(room.getByText('VAT', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Spa/ }).getByText('from NPR 5,000.00 a night')).toBeVisible();

    const vat = page.getByRole('row', { name: /^VAT/ });

    await expect.element(vat.getByText('13%')).toBeVisible();
    await expect.element(vat.getByText('15% from 10 Dec 2026')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Tourism fee/ }).getByText('NPR 100.00 a guest a night')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Tourism fee/ }).getByText('In the price')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Guest ledger/ }).getByText('Guest ledger', { exact: true }).last()).toBeVisible();
  });

  it('changes a tax rate from a date', async () => {
    const calls = actions();
    await render(settings({ actions: calls }));
    await page.getByRole('button', { name: 'Change the rate of SC' }).click();
    await page.getByLabelText('From', { exact: true }).fill('2027-01-01');
    await page.getByLabelText('Percent').fill('12.5');
    await page.getByRole('button', { name: 'Change rate', exact: true }).click();

    expect(calls.changeTaxRate).toHaveBeenCalledWith(expect.objectContaining({
      input: { end: false, code: 'SC', from: '2027-01-01', kind: 'percent', percent: '12.5', amount: null, inclusive: false, compoundOrder: 1 },
    }));

    await expect.element(page.getByRole('status')).toHaveTextContent('SC has a new rate.');
  });

  it('adds a charge code with a tax from a price a night on, and shows a slab error from the server', async () => {
    const calls = actions();
    calls.createChargeCode.mockResolvedValueOnce({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { 'taxes.0.slabMax': ['order'] } } });
    await render(settings({ actions: calls }));
    await page.getByRole('button', { name: 'New charge code' }).click();
    await page.getByLabelText('Code', { exact: true }).fill('laundry_x');
    await page.getByLabelText('Name', { exact: true }).fill('Express laundry');
    await page.getByRole('checkbox', { name: /^VAT/ }).click();
    await page.getByLabelText('From (a night)').fill('1000');
    await page.getByLabelText('Under (a night)').fill('500');
    await page.getByRole('button', { name: 'Add charge code' }).click();

    expect(calls.createChargeCode).toHaveBeenCalledWith(expect.objectContaining({
      input: { code: 'LAUNDRY_X', name: 'Express laundry', category: 'misc', revenueAccountId: ID(4), taxes: [{ code: 'VAT', slabMin: '1000', slabMax: '500' }] },
    }));

    await expect.element(page.getByText('Make this higher than From.')).toBeVisible();
    // Switched-off accounts aren't offered
    await expect.element(page.getByRole('option', { name: '4900 Old revenue' })).not.toBeInTheDocument();
  });

  it('is read-only without accounting.manage', async () => {
    await render(settings({ actions: null }));

    await expect.element(page.getByRole('row', { name: /Room nights/ })).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Edit|New|Change/ })).not.toBeInTheDocument();
  });
});
