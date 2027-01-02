import type { SearchOption } from './SearchSelect';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import en from '@/locales/en.json';
import { SearchSelect } from './SearchSelect';
import '@/styles/global.css';

// The searchable select used for stock items and accounts: type to narrow, keys to pick, in a sheet.

const OPTIONS: SearchOption[] = [
  { value: 'oil', label: 'Sunflower oil', hint: '3 litre held', keywords: ['सूर्यमुखी तेल'] },
  { value: 'rice', label: 'Basmati rice', hint: '12.5 kg held', keywords: ['बासमती चामल'] },
  { value: 'vinegar', label: 'Vinegar', hint: '6 litre held' },
];

function Host(props: { options?: SearchOption[]; onChange?: (value: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <NextIntlClientProvider locale="en" messages={en}>
      <Sheet open>
        <SheetContent>
          <SheetTitle>Issue stock</SheetTitle>
          <label htmlFor="item">Item</label>
          <SearchSelect
            id="item"
            value={value}
            placeholder="Choose an item"
            options={props.options ?? OPTIONS}
            onChange={(next) => {
              setValue(next);
              props.onChange?.(next);
            }}
          />
        </SheetContent>
      </Sheet>
    </NextIntlClientProvider>
  );
}

describe('SearchSelect', () => {
  it('narrows as you type, in English or Nepali, and picks with a click', async () => {
    const onChange = vi.fn();
    await render(<Host onChange={onChange} />);
    await page.getByRole('combobox', { name: 'Item' }).click();

    await expect.element(page.getByRole('option')).toHaveLength(3);

    await userEvent.keyboard('चामल');

    await expect.element(page.getByRole('option')).toHaveLength(1);

    await page.getByRole('option', { name: /Basmati rice/ }).click();

    expect(onChange).toHaveBeenCalledWith('rice');
    await expect.element(page.getByRole('combobox', { name: 'Item' })).toHaveValue('Basmati rice');
  });

  it('moves with the arrow keys and picks with Enter; Escape closes the list and not the sheet', async () => {
    const onChange = vi.fn();
    await render(<Host onChange={onChange} />);
    await page.getByRole('combobox', { name: 'Item' }).click();
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}');

    expect(onChange).toHaveBeenCalledWith('vinegar');

    await userEvent.keyboard('{ArrowDown}');

    await expect.element(page.getByRole('listbox')).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
    await expect.element(page.getByRole('dialog', { name: 'Issue stock' })).toBeVisible();
  });

  it('picks what matches the typing when Enter comes before the list redraws', async () => {
    const onChange = vi.fn();
    await render(<Host onChange={onChange} />);
    await page.getByRole('combobox', { name: 'Item' }).click();
    // One keystroke sequence: no time for the deferred list to catch up
    await userEvent.keyboard('vine{Enter}');

    expect(onChange).toHaveBeenCalledWith('vinegar');
  });

  it('says when nothing matches, and draws at most 50 of a long list', async () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ value: `i${i}`, label: `Item ${i}` }));
    await render(<Host options={many} />);
    await page.getByRole('combobox', { name: 'Item' }).click();

    await expect.element(page.getByRole('option')).toHaveLength(50);
    await expect.element(page.getByText('Showing 50 of 300. Type more to narrow it down.')).toBeVisible();

    await userEvent.keyboard('item 29');

    // Item 29, 129, 229 and 290–299
    await expect.element(page.getByRole('option')).toHaveLength(13);

    await userEvent.keyboard('x');

    await expect.element(page.getByText('Nothing matches “item 29x”.')).toBeVisible();
  });
});
