import type { BillingView } from '../billingModel';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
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
  subscription: { planCode: 'professional', status: 'trialing', periodEnd: '2027-01-13', provider: 'manual' },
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
    await wrap(<BillingOverview billing={billing({ subscription: { planCode: 'starter', status: 'past_due', periodEnd: '2026-12-01', provider: 'manual' }, usage: { properties: { used: 1, max: 1 }, rooms: { used: 20, max: 20 } } })} />);

    await expect.element(page.getByText(/Payment was due/)).toBeVisible();
    await expect.element(page.getByText(/At the limit/).first()).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Email support@stayflo.com' })).toHaveAttribute('href', expect.stringContaining('mailto:support@stayflo.com?subject=Billing%3A%20Bhumija%20Group'));
  });

  describe('through Stripe, outside Nepal (Unit 12.4)', () => {
    const inr = billing({
      fiscalCalendar: 'april',
      plans: [
        { code: 'starter', name: 'Starter', maxProperties: 1, maxRooms: 20, priceMinor: '199900', currency: 'INR' },
        { code: 'professional', name: 'Professional', maxProperties: 3, maxRooms: 150, priceMinor: '599900', currency: 'INR' },
      ],
      upgrade: { kind: 'stripe', subscribed: false, email: 'support@stayflo.com' },
    });

    it('picks a plan in the group\'s currency, defaulting to the current one, and opens Stripe Checkout', async () => {
      const checkout = vi.fn(async () => ({ ok: false as const, error: { code: 'CONFLICT' as const, message: 'x', fieldErrors: { provider: ['unavailable'] } } }));
      await wrap(<BillingOverview billing={inr} actions={{ checkout, portal: vi.fn() }} />);

      await expect.element(page.getByText(/billed monthly in INR/)).toBeVisible();
      await expect.element(page.getByRole('radio', { name: /Professional/ })).toBeChecked();
      await expect.element(page.getByText('₹5,999.00 a month')).toBeVisible();

      await page.getByRole('radio', { name: /Starter/ }).click();
      await page.getByRole('button', { name: 'Continue to payment' }).click();

      expect(checkout).toHaveBeenCalledWith(expect.objectContaining({ input: { planCode: 'starter' } }));

      await expect.element(page.getByRole('alert')).toHaveTextContent('Stripe isn’t answering. Try again in a moment.');
    });

    it('sends a subscribed group to Stripe\'s portal, and says how it came back from Checkout', async () => {
      const portal = vi.fn(async () => ({ ok: false as const, error: { code: 'CONFLICT' as const, message: 'x' } }));
      await wrap(<BillingOverview billing={{ ...inr, subscription: { planCode: 'professional', status: 'active', periodEnd: '2027-01-13', provider: 'stripe' }, upgrade: { kind: 'stripe', subscribed: true, email: 'support@stayflo.com' } }} actions={{ checkout: vi.fn(), portal }} checkout="success" />);

      await expect.element(page.getByRole('status')).toHaveTextContent(/once Stripe confirms the payment/);
      await expect.element(page.getByText(/You pay StayFlo through Stripe, monthly in INR/)).toBeVisible();
      expect(page.getByRole('radio').elements()).toHaveLength(0);

      await page.getByRole('button', { name: 'Manage billing' }).click();

      expect(portal).toHaveBeenCalledWith(expect.objectContaining({ input: {} }));
    });
  });

  it('colours a meter only at its limit (amber) or past it (red)', () => {
    expect([meterTone({ used: 19, max: 20 }), meterTone({ used: 20, max: 20 }), meterTone({ used: 22, max: 20 }), meterTone({ used: 900, max: null })])
      .toEqual(['neutral', 'warn', 'danger', 'neutral']);
  });
});
