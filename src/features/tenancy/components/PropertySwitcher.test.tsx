import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { PropertySwitcherMenu } from './PropertySwitcher';

const properties = [
  { id: 'p1', slug: 'kathmandu', name: 'Hotel Kathmandu' },
  { id: 'p2', slug: 'pokhara', name: 'Lakeside Pokhara' },
];

function renderSwitcher(propertySlug?: string, list = properties) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PropertySwitcherMenu properties={list} currentSlug={propertySlug} />
    </NextIntlClientProvider>,
  );
}

describe('PropertySwitcher', () => {
  it('shows the property from the URL and lists the others with links', async () => {
    await renderSwitcher('pokhara');

    await page.getByRole('button', { name: 'Lakeside Pokhara' }).click();

    await expect.element(page.getByRole('menuitem', { name: /Hotel Kathmandu/ })).toHaveAttribute('href', '/dashboard/kathmandu');
    await expect.element(page.getByRole('menuitem', { name: /Lakeside Pokhara/ })).toHaveAttribute('aria-current', 'page');
    await expect.element(page.getByRole('menuitem', { name: 'All properties' })).toHaveAttribute('href', '/dashboard/properties');
  });

  it('asks to choose on group pages, and says when there is nothing to choose', async () => {
    await renderSwitcher(undefined, []);

    await page.getByRole('button', { name: 'Choose property' }).click();

    await expect.element(page.getByRole('menuitem', { name: 'No properties yet' })).toBeInTheDocument();
  });
});
