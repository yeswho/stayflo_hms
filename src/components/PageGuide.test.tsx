import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { PageGuide } from './PageGuide';
import '@/styles/global.css';

const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => (
  <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>
);

describe('PageGuide', () => {
  it('opens the page\'s guide from the question mark: its steps in order, its words and what to know', async () => {
    await render(wrap(<PageGuide page="expenses" />));

    await page.getByRole('button', { name: 'How expenses work' }).click();
    const sheet = page.getByRole('dialog', { name: 'How expenses work' });

    await expect.element(sheet.getByRole('heading', { name: 'Step by step' })).toBeVisible();
    await expect.element(sheet.getByRole('listitem').first()).toHaveTextContent('Record it');
    // A button the page shows is named in bold
    await expect.element(sheet.getByText('Record expense', { exact: true })).toHaveClass(/font-medium/);
    await expect.element(sheet.getByRole('term').filter({ hasText: 'VAT to claim' })).toBeVisible();
    await expect.element(sheet.getByRole('heading', { name: 'Good to know' })).toBeVisible();
  });

  it('leaves out a section the guide doesn\'t have', async () => {
    await render(wrap(<PageGuide page="walkIn" />));

    await page.getByRole('button', { name: 'How a walk-in works' }).click();

    await expect.element(page.getByRole('heading', { name: 'Good to know' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Words you\'ll see' })).not.toBeInTheDocument();
  });

  it('opens with ? from anywhere on the page, in Nepali too', async () => {
    await render(wrap(<PageGuide page="cash" />, 'ne'));

    await userEvent.keyboard('?');

    await expect.element(page.getByRole('dialog', { name: 'नगद दराज कसरी चल्छ' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'चरणबद्ध' })).toBeVisible();
  });
});
