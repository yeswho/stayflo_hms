import type { BillingView } from '../billingModel';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { meterTone } from '../billingModel';
import { BillingOverview } from './BillingOverview';
import '@/styles/global.css';

const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);

const billing = (extra: Partial<BillingView> = {}): BillingView => ({
  orgName: 'Bhumija Group',
  fiscalCalendar: 'nepal',
  today: '2026-12-14',
  subscription: { planCode: 'professional', status: 'trialing', periodEnd: '2027-01-13' },
  usage: { properties: { used: 1, max: 3 }, rooms: { used: 33, max: 150 } },
  plans: [
    { code: 'starter', name: 'Starter', maxProperties: 1, maxRooms: 20, priceMinor: '250000', currency: 'NPR' },
    { code: 'professional', name: 'Professional', maxProperties: 3, maxRooms: 150, priceMinor: '750000', currency: 'NPR' },
    { code: 'group', name: 'Group', maxProperties: null, maxRooms: null, priceMinor: '2000000', currency: 'NPR' },
  ],
  upgrade: { kind: 'contact', email: 'support@stayflo.com', methods: ['bank_transfer', 'fonepay'] },
  ...extra,
});

describe('billing page (Unit 7.1)', () => {
  it('shows the plan, the days left in the trial, usage against limits and the plans', async () => {
    await wrap(<BillingOverview billing={billing()} />);

    await expect.element(page.getByRole('heading', { name: /Professional plan/ })).toBeVisible();
    await expect.element(page.getByText('Trial', { exact: true })).toBeVisible();
    await expect.element(page.getByText(/in 30 days/)).toBeVisible();
    await expect.element(page.getByText('33 of 150')).toBeVisible();
    await expect.element(page.getByRole('meter', { name: 'Active rooms' })).toHaveAttribute('aria-valuenow', '33');
    await expect.element(page.getByRole('row', { name: /Group/ })).toHaveTextContent(/No limit/);
    await expect.element(page.getByRole('row', { name: /Professional/ })).toHaveAttribute('aria-current', 'true');
  });

  it('marks a limit that is reached, and sends the group to StayFlo to pay or upgrade', async () => {
    await wrap(<BillingOverview billing={billing({ subscription: { planCode: 'starter', status: 'past_due', periodEnd: '2026-12-01' }, usage: { properties: { used: 1, max: 1 }, rooms: { used: 20, max: 20 } } })} />);

    await expect.element(page.getByText(/Payment was due/)).toBeVisible();
    await expect.element(page.getByText(/At the limit/).first()).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Email support@stayflo.com' })).toHaveAttribute('href', expect.stringContaining('mailto:support@stayflo.com?subject=Billing%3A%20Bhumija%20Group'));
  });

  it('colours a meter only at its limit (amber) or past it (red)', () => {
    expect([meterTone({ used: 19, max: 20 }), meterTone({ used: 20, max: 20 }), meterTone({ used: 22, max: 20 }), meterTone({ used: 900, max: null })])
      .toEqual(['neutral', 'warn', 'danger', 'neutral']);
  });
});
