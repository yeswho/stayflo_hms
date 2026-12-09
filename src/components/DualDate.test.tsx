import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { DualDate } from './DualDate';

function renderIn(locale: 'en' | 'ne', element: React.ReactNode) {
  return render(<NextIntlClientProvider locale={locale} messages={locale === 'ne' ? ne : en}>{element}</NextIntlClientProvider>);
}

describe('DualDate', () => {
  it('shows AD with BS alongside on the Nepal calendar', async () => {
    await renderIn('en', <DualDate date="2026-12-07" calendar="nepal" />);

    await expect.element(page.getByText('7 Dec 2026')).toHaveAttribute('datetime', '2026-12-07');
    await expect.element(page.getByText('21 Mangsir 2083 BS')).toBeInTheDocument();
  });

  it('writes both dates in Nepali with Devanagari digits', async () => {
    await renderIn('ne', <DualDate date="2024-07-16" calendar="nepal" />);

    await expect.element(page.getByText('२०८१ साउन १ वि.सं.')).toBeInTheDocument();
    await expect.element(page.getByText('२०२४ जुलाई १६')).toHaveAttribute('datetime', '2024-07-16');
  });

  it('shows only AD on the Gregorian calendar or outside the BS table', async () => {
    const both = (
      <>
        <DualDate date="2026-12-07" calendar="gregorian" />
        <DualDate date="2040-01-01" calendar="nepal" />
      </>
    );
    await renderIn('en', both);

    await expect.element(page.getByText('1 Jan 2040')).toBeInTheDocument();

    expect(document.body.textContent).not.toContain('BS');
  });
});
