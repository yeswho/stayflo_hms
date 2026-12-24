import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { Pricing } from './Pricing';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const plans = [
  { code: 'starter', name: 'Starter', maxProperties: 1, maxRooms: 20, priceMinor: '250000', currency: 'NPR' },
  { code: 'professional', name: 'Professional', maxProperties: 3, maxRooms: 150, priceMinor: '750000', currency: 'NPR' },
  { code: 'group', name: 'Group', maxProperties: null, maxRooms: null, priceMinor: '2000000', currency: 'NPR' },
];
const TRIAL = { days: 30, planCode: 'professional' };

describe('home page pricing (Unit 7.5)', () => {
  it('shows each plan\'s monthly price and limits, marks the trial plan and offers the trial', async () => {
    render(<NextIntlClientProvider locale="en" messages={en}><Pricing plans={plans} trial={TRIAL} /></NextIntlClientProvider>);

    await expect.element(page.getByRole('heading', { name: 'Plans for one hotel or a whole group' })).toBeVisible();
    await expect.element(page.getByText('NPR 2,500', { exact: true })).toBeVisible();
    await expect.element(page.getByText('NPR 20,000', { exact: true })).toBeVisible();
    await expect.element(page.getByText('1 property', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Up to 3 properties')).toBeVisible();
    await expect.element(page.getByText('Any number of rooms')).toBeVisible();
    await expect.element(page.getByText('Free trial plan')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Start your 30-day trial' })).toHaveAttribute('href', '/sign-up');
  });

  it('prices in Devanagari digits in Nepali', async () => {
    render(<NextIntlClientProvider locale="ne" messages={ne}><Pricing plans={plans} trial={TRIAL} /></NextIntlClientProvider>);

    await expect.element(page.getByText('रु. २,५००', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('link', { name: '३० दिने परीक्षण सुरु गर्नुहोस्' })).toBeVisible();
  });

  it('points to support instead of prices when the catalogue can\'t be read', async () => {
    render(<NextIntlClientProvider locale="en" messages={en}><Pricing plans={[]} trial={TRIAL} /></NextIntlClientProvider>);

    await expect.element(page.getByRole('link', { name: 'support@stayflo.com' })).toHaveAttribute('href', 'mailto:support@stayflo.com');
  });
});
