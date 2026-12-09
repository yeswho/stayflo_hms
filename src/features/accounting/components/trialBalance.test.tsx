import type { TrialBalance as TrialBalanceData } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { TrialBalance } from './TrialBalance';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const data = (extra: Partial<TrialBalanceData> = {}): TrialBalanceData => ({
  asOf: '2026-12-08',
  rows: [
    { accountId: 'a1', code: '1000', name: 'Cash on hand', type: 'asset', debitMinor: '490000', creditMinor: '0' },
    { accountId: 'a2', code: '1100', name: 'Guest ledger', type: 'asset', debitMinor: '1273000', creditMinor: '0' },
    { accountId: 'a3', code: '2100', name: 'VAT payable', type: 'liability', debitMinor: '0', creditMinor: '145860' },
    { accountId: 'a4', code: '4000', name: 'Room revenue', type: 'revenue', debitMinor: '0', creditMinor: '1617140' },
  ],
  totalDebitMinor: '1763000',
  totalCreditMinor: '1763000',
  waiting: { postings: 0, from: null },
  journaledThrough: '2026-12-07',
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

describe('TrialBalance (Unit 4.7)', () => {
  it('lists each account on its side with equal totals, amounts without the currency', async () => {
    await render(wrap(<TrialBalance data={data()} businessDate="2026-12-08" currency="NPR" calendar="nepal" property={property} post={null} />));

    await expect.element(page.getByRole('columnheader', { name: 'Debit (NPR)' })).toBeVisible();

    const cash = page.getByRole('row').filter({ hasText: 'Cash on hand' });

    await expect.element(cash).toHaveTextContent('4,900.00');
    await expect.element(page.getByRole('row').filter({ hasText: 'Total' })).toHaveTextContent('17,630.0017,630.00');
    await expect.element(page.getByText(/Journal posted through 7 Dec 2026/)).toBeVisible();
    await expect.element(page.getByLabelText('As of business date')).toHaveValue('2026-12-08');
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Post to journal' })).not.toBeInTheDocument();
  });

  it('names what is waiting and posts it for those who may', async () => {
    const post = vi.fn().mockResolvedValue({ ok: true, data: { entries: [{ businessDate: '2026-12-07' }, { businessDate: '2026-12-08' }] } });
    await render(wrap(<TrialBalance data={data({ rows: [], totalDebitMinor: '0', totalCreditMinor: '0', journaledThrough: null, waiting: { postings: 12, from: '2026-12-07' } })} businessDate="2026-12-08" currency="NPR" calendar="gregorian" property={property} post={post} />));

    await expect.element(page.getByText('No journal entries on or before this date.')).toBeVisible();
    await expect.element(page.getByRole('note')).toHaveTextContent('12 postings aren’t in the journal yet, the earliest from 7 Dec 2026.');

    await page.getByRole('button', { name: 'Post to journal' }).click();

    expect(post).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: {} }));
    await expect.element(page.getByText('Posted 2 days to the journal.')).toBeVisible();
    expect(refresh).toHaveBeenCalled();
  });

  it('explains a charge without an account', async () => {
    const post = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { accounts: ['unmapped', 'charge code x'] } } });
    await render(wrap(<TrialBalance data={data({ waiting: { postings: 1, from: '2026-12-08' } })} businessDate="2026-12-08" currency="NPR" calendar="gregorian" property={property} post={post} />));
    await page.getByRole('button', { name: 'Post to journal' }).click();

    await expect.element(page.getByText('A charge, tax or payment method has no account. Check the chart of accounts.')).toBeVisible();
  });
});
