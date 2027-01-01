import type { CashView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { Cash } from './Cash';
import '@/styles/global.css';

// Finance → Cash (Unit 15.3): what the drawer should hold and why, the count by note with its live
// difference and reason, bank deposits, the first count, and Nepali.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>;
const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const TODAY = '2027-01-11';

const view = (extra: Partial<CashView> = {}): CashView => ({
  businessDate: TODAY,
  last: { businessDate: '2027-01-10', countedMinor: '2000000', countedAt: '2027-01-10T16:00:00Z' },
  parts: {
    guestPaymentsMinor: '500000',
    companyPaymentsMinor: '250000',
    expensesReversedMinor: '0',
    refundsMinor: '100000',
    expensesMinor: '120000',
    vendorPaymentsMinor: '300000',
    depositsMinor: '400000',
    withdrawalsMinor: '0',
  },
  openingMinor: '2000000',
  inMinor: '750000',
  outMinor: '520000',
  bankedMinor: '400000',
  expectedMinor: '1830000',
  today: null,
  notes: [100000, 50000, 10000, 5000, 2000, 1000, 500],
  counts: [{ id: 'c1', businessDate: '2027-01-10', opening: true, openingMinor: '0', inMinor: '0', outMinor: '0', bankedMinor: '0', expectedMinor: '2000000', countedMinor: '2000000', differenceMinor: '0', reason: null, countedBy: 'Bikash Rai', countedAt: '2027-01-10T16:00:00Z' }],
  transfers: [{ id: 't1', direction: 'deposit', amountMinor: '400000', reference: 'SLIP-7', note: null, businessDate: TODAY, createdBy: 'Sita Thapa', createdAt: '2027-01-11T05:00:00Z' }],
  ...extra,
});

const show = (props: Partial<Parameters<typeof Cash>[0]> = {}, locale: 'en' | 'ne' = 'en') =>
  render(wrap(<Cash view={view()} currency="NPR" timezone="Asia/Kathmandu" property={property} count={ok()} transfer={ok()} {...props} />, locale));

describe('Cash (Unit 15.3)', () => {
  it('shows what the drawer should hold, how it is made since the last count, and the history', async () => {
    await show();

    await expect.element(page.getByText('Should be in the drawer').first()).toBeVisible();
    await expect.element(page.getByText('NPR 18,300.00').first()).toBeVisible();
    await expect.element(page.getByText('Since the count on 10 Jan 2027 at 21:45')).toBeVisible();
    await expect.element(page.getByRole('rowheader', { name: 'Guest, house-account and event payments' })).toBeVisible();
    await expect.element(page.getByRole('rowheader', { name: 'Paid to vendors (after TDS)' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Opening count' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Deposit to the bank' })).toBeVisible();
  });

  it('counts by note, shows the difference as it is typed, and asks why before saving', async () => {
    const count = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { reason: ['required'], difference: ['-300.00'] } } });
    await show({ count });
    await page.getByRole('button', { name: 'Count the drawer' }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText('How many 1,000 notes').fill('18');

    await expect.element(dialog.getByText('Short')).toBeVisible();
    await expect.element(dialog.getByText('NPR 300.00')).toBeVisible();
    await expect.element(dialog.getByLabelText(/^Why is it different\?/)).toBeVisible();

    // The server has the final word on the reason
    await dialog.getByRole('button', { name: 'Save the count' }).click();

    await expect.element(dialog.getByText('Say why the drawer is over or short.')).toBeVisible();
    expect(count).toHaveBeenLastCalledWith(expect.objectContaining({ input: expect.objectContaining({ reason: null }) }));

    await dialog.getByLabelText(/^Why is it different\?/).fill('Change given wrongly');
    await dialog.getByRole('button', { name: 'Save the count' }).click();

    expect(count).toHaveBeenLastCalledWith(expect.objectContaining({
      input: expect.objectContaining({ mode: 'notes', coins: '0', reason: 'Change given wrongly', notes: expect.arrayContaining([{ valueMinor: 100000, quantity: 18 }, { valueMinor: 50000, quantity: 0 }]) }),
    }));
  });

  it('counts as a total, and hides the count once today\'s is saved', async () => {
    const count = ok({});
    await show({ count });
    await page.getByRole('button', { name: 'Count the drawer' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('As a total').click();
    await dialog.getByLabelText(/^Cash counted/).fill('18300');

    await expect.element(dialog.getByText('Difference', { exact: true })).toBeVisible();

    await dialog.getByRole('button', { name: 'Save the count' }).click();

    expect(count).toHaveBeenCalledWith(expect.objectContaining({ input: { mode: 'total', total: '18300', reason: null } }));
    await expect.element(page.getByText('The count is saved.')).toBeVisible();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('records a deposit with its slip, and explains an amount over what the drawer holds', async () => {
    const transfer = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { amount: ['over_cash'], expected: ['18300.00'] } } });
    await show({ transfer });
    await page.getByRole('button', { name: 'Bank deposit or withdrawal' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText(/^Amount/).fill('20000');
    await dialog.getByLabelText(/^Deposit slip number/).fill('SLIP-8');
    await dialog.getByRole('button', { name: 'Record the deposit' }).click();

    expect(transfer).toHaveBeenCalledWith(expect.objectContaining({ input: { direction: 'deposit', amount: '20000', reference: 'SLIP-8', note: null } }));
    await expect.element(dialog.getByText('That’s more than the drawer should hold (NPR 18,300.00).')).toBeVisible();
  });

  it('offers the first count when nothing was counted, and no bank movements without the permission', async () => {
    await show({ view: view({ last: null, counts: [], transfers: [] }), transfer: null });

    await expect.element(page.getByRole('button', { name: 'First count' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Bank deposit or withdrawal' })).not.toBeInTheDocument();
    await expect.element(page.getByText('No count yet: the first one sets the starting cash')).toBeVisible();
    await expect.element(page.getByText('The drawer hasn’t been counted yet')).toBeVisible();
  });

  it('says today\'s count is done, short in red', async () => {
    const today = { ...view().counts[0]!, id: 'c2', businessDate: TODAY, opening: false, expectedMinor: '1830000', countedMinor: '1800000', differenceMinor: '-30000', reason: 'Change given wrongly', countedAt: '2027-01-11T16:10:00Z' };
    await show({ view: view({ today, counts: [today, ...view().counts] }) });

    await expect.element(page.getByRole('button', { name: 'Count the drawer' })).not.toBeInTheDocument();
    await expect.element(page.getByText('Counted NPR 18,000.00 at 21:55 by Bikash Rai')).toBeVisible();
    await expect.element(page.getByText(/Short by NPR 300.00/)).toHaveClass(/text-destructive/);
  });

  it('reads in Nepali', async () => {
    await show({}, 'ne');

    await expect.element(page.getByRole('button', { name: 'दराज गन्नुहोस्' })).toBeVisible();
    await expect.element(page.getByText('दराजमा हुनुपर्ने').first()).toBeVisible();
  });
});
