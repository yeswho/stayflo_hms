import type { CountSheetView, StockItemRow, StoresView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { StockCount } from './StockCount';
import { Stores } from './Stores';
import { StoresHelp } from './StoresHelp';
import '@/styles/global.css';

// Operations → Stores (Unit 15.4): stock on hand with what is low, issuing with what the store holds and the
// server's refusal, an item's movements, the count screen's live differences and reason,
// the empty first run, and Nepali.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const base = '/dashboard/pokhara/stores';

const rice: StockItemRow = {
  id: ID(10),
  name: 'Rice',
  nameNe: 'चामल',
  unit: 'kg',
  expenseCategoryId: ID(20),
  category: 'Groceries and vegetables',
  categoryNe: 'किराना र तरकारी',
  reorderLevel: '20',
  isActive: true,
  held: [{ storeId: ID(1), quantity: '12.5', valueMinor: '156250' }],
  quantity: '12.5',
  valueMinor: '156250',
  low: true,
};
const oil: StockItemRow = { ...rice, id: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', reorderLevel: '0', held: [{ storeId: ID(2), quantity: '2', valueMinor: '60000' }], quantity: '2', valueMinor: '60000', low: false };

const view = (extra: Partial<StoresView> = {}): StoresView => ({
  stores: [{ id: ID(1), name: 'Main store', nameNe: 'मुख्य भण्डार', isActive: true }, { id: ID(2), name: 'Bar', nameNe: null, isActive: true }],
  items: [oil, rice],
  categories: [{ id: ID(20), name: 'Groceries and vegetables', nameNe: null }],
  counts: [{ id: ID(30), store: 'Main store', businessDate: '2027-01-10', lines: 2, differenceMinor: '-25000', reason: 'Month-end count', countedBy: 'Bikash Rai' }],
  movements: null,
  returnable: [],
  ...extra,
});

const show = (props: Partial<Parameters<typeof Stores>[0]> = {}, locale: 'en' | 'ne' = 'en') =>
  render(wrap(
    <Stores view={view()} currency="NPR" base={base} property={property} saveStore={ok()} saveItem={ok()} opening={ok()} issue={ok()} transfer={ok()} waste={ok()} return={ok()} canCount canRequests {...props} />,
    locale,
  ));

describe('Stores (Unit 15.4)', () => {
  it('shows stock on hand by store with its value, and what is at or below its reorder level', async () => {
    await show();

    await expect.element(page.getByText('NPR 2,162.50').first()).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Rice' })).toHaveAttribute('href', `${base}?item=${ID(10)}`);
    await expect.element(page.getByText('Low', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: '−NPR 250.00' })).toBeVisible();

    // One store at a time
    await page.getByRole('radiogroup').getByText('Bar').click();

    await expect.element(page.getByText('NPR 600.00').first()).toBeVisible();
    // Only what the Bar holds: the Main store's rice isn't listed there at 0
    await expect.element(page.getByRole('link', { name: 'Cooking oil' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Rice' })).not.toBeInTheDocument();
  });

  it('highlights low stock on its row, and lists only it at one click', async () => {
    await show();

    await expect.element(page.getByRole('row', { name: /Rice/ })).toHaveClass(/bg-signal-warn/);
    await expect.element(page.getByRole('row', { name: /Cooking oil/ })).not.toHaveClass(/bg-signal-warn/);

    await page.getByRole('checkbox', { name: 'Only low or out of stock (1)' }).click();

    await expect.element(page.getByRole('link', { name: 'Rice' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Cooking oil' })).not.toBeInTheDocument();
  });

  it('searches the items on the page as you type, from / too', async () => {
    await show();
    await userEvent.keyboard('/');

    await expect.element(page.getByRole('searchbox', { name: 'Search items' })).toHaveFocus();

    await userEvent.keyboard('oil');

    await expect.element(page.getByRole('link', { name: 'Cooking oil' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Rice' })).not.toBeInTheDocument();
    await expect.element(page.getByText('1 of 2')).toBeVisible();

    // Nepali names and categories are searched too
    await page.getByRole('searchbox', { name: 'Search items' }).fill('चामल');

    await expect.element(page.getByRole('link', { name: 'Rice' })).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search items' }).fill('vinegar');

    await expect.element(page.getByText('No item matches “vinegar”.')).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect.element(page.getByRole('link', { name: 'Rice' })).toBeVisible();
  });

  it('marks an item not stocked anywhere, and says when a store holds nothing yet', async () => {
    const vinegar: StockItemRow = { ...oil, id: ID(12), name: 'Vinegar', held: [], quantity: '0', valueMinor: '0' };
    const rum: StockItemRow = { ...oil, id: ID(13), name: 'Rum', held: [{ storeId: ID(3), quantity: '0', valueMinor: '0' }], quantity: '0', valueMinor: '0' };
    await show({ view: view({ stores: [...view().stores, { id: ID(3), name: 'Rooftop', nameNe: null, isActive: true }, { id: ID(4), name: 'Laundry', nameNe: null, isActive: true }], items: [oil, rice, vinegar, rum] }) });

    await expect.element(page.getByRole('row', { name: /Vinegar/ })).toHaveTextContent('Not in a store yet');

    // A store whose item ran out still lists it, at 0, to reorder
    await page.getByRole('radiogroup').getByText('Rooftop').click();

    await expect.element(page.getByRole('row', { name: /Rum/ })).toHaveTextContent(/Out of stock/);
    await expect.element(page.getByRole('link', { name: 'Vinegar' })).not.toBeInTheDocument();

    await page.getByRole('radiogroup').getByText('Laundry').click();

    await expect.element(page.getByText('Laundry holds nothing yet')).toBeVisible();

    await page.getByRole('button', { name: 'Opening stock' }).last().click();

    await expect.element(page.getByRole('dialog').getByRole('combobox').first()).toHaveValue(ID(4));
  });

  it('issues from a store, showing what it holds, and explains the server\'s refusal', async () => {
    const issue = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '12.5'] } } });
    await show({ issue });
    await page.getByRole('button', { name: 'Issue stock' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText('Item', { exact: true }).click();
    await userEvent.keyboard('ric');
    await page.getByRole('option', { name: /^Rice/ }).click();

    await expect.element(dialog.getByText('The store holds 12.5 kg.')).toBeVisible();

    await dialog.getByLabelText('Quantity (kg)').fill('15');
    await dialog.getByLabelText('Department').selectOptions('events');
    await dialog.getByRole('button', { name: 'Issue', exact: true }).click();

    await vi.waitFor(() => expect(issue).toHaveBeenCalledOnce());

    expect(issue.mock.calls[0]![0].input).toEqual({ storeId: ID(1), department: 'events', note: null, lines: [{ itemId: ID(10), quantity: '15' }] });

    await expect.element(dialog.getByText('The store holds only 12.5.')).toBeVisible();
  });

  it('marks an item that ran out in red, counts it in the summary, and keeps it in its store at 0', async () => {
    const salt: StockItemRow = { ...oil, id: ID(12), name: 'Salt', nameNe: 'नुन', unit: 'packet', held: [{ storeId: ID(1), quantity: '0', valueMinor: '0' }], quantity: '0', valueMinor: '0' };
    await show({ view: view({ items: [oil, rice, salt] }) });

    // A quiet summary above the table: oil and rice in stock, rice low, salt out
    await expect.element(page.getByText('2 in stock · 1 low · 1 out of stock')).toBeVisible();

    // The buy list takes both: low rice and the salt that ran out
    await page.getByRole('checkbox', { name: 'Only low or out of stock (2)' }).click();

    await expect.element(page.getByRole('link', { name: 'Cooking oil' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Rice' })).toBeVisible();

    await page.getByRole('checkbox', { name: 'Only low or out of stock (2)' }).click();

    const row = page.getByRole('row').filter({ hasText: 'Salt' });

    await expect.element(row.getByText('Out of stock')).toBeVisible();
    await expect.element(row.getByText('0', { exact: true })).toHaveClass(/text-signal-danger/);

    // The Main store still lists it, at 0, to be reordered
    await page.getByRole('radiogroup').getByText('Main store').click();

    await expect.element(row.getByText('Out of stock')).toBeVisible();

    // Nothing to issue: the picker leaves it out
    await page.getByRole('button', { name: 'Issue stock' }).click();
    await page.getByRole('dialog').getByLabelText('Item', { exact: true }).click();

    await expect.element(page.getByRole('listbox').getByRole('option')).toHaveLength(1);
    await expect.element(page.getByRole('option', { name: /^Rice/ })).toBeVisible();
  });

  it('shows Return to store only once something has been issued', async () => {
    // Nothing issued yet: no button
    await show();

    await expect.element(page.getByRole('button', { name: 'Return to store' })).not.toBeInTheDocument();
  });

  it('returns stock from the department that took it, into the store it came from', async () => {
    const giveBack = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_returnable', '3'] } } });
    await show({
      return: giveBack,
      view: view({ returnable: [{ storeId: ID(1), department: 'kitchen', itemId: ID(10), quantity: '3' }, { storeId: ID(2), department: 'other', itemId: ID(11), quantity: '0.5' }] }),
    });
    await page.getByRole('button', { name: 'Return to store' }).click();
    const dialog = page.getByRole('dialog');

    await expect.element(dialog.getByLabelText('Into')).toHaveValue(ID(1));
    await expect.element(dialog.getByLabelText('Returned by')).toHaveValue('kitchen');

    // Only what the kitchen took from the Main store
    await dialog.getByLabelText('Item', { exact: true }).click();

    await expect.element(page.getByRole('listbox').getByRole('option')).toHaveLength(1);

    await page.getByRole('option', { name: /^Rice/ }).click();

    await expect.element(dialog.getByText('Kitchen can give back 3 kg.')).toBeVisible();

    await dialog.getByLabelText('Quantity (kg)').fill('4');
    await dialog.getByRole('button', { name: 'Take back' }).click();

    await vi.waitFor(() => expect(giveBack).toHaveBeenCalledOnce());

    expect(giveBack.mock.calls[0]![0].input).toEqual({ storeId: ID(1), department: 'kitchen', note: null, lines: [{ itemId: ID(10), quantity: '4' }] });

    await expect.element(dialog.getByText('Only 3 can come back: no more than was issued.')).toBeVisible();

    // Another department with nothing taken from here says so
    await dialog.getByLabelText('Returned by').selectOptions('housekeeping');

    await expect.element(dialog.getByText('Housekeeping hasn\'t taken anything from this store that it can give back.')).toBeVisible();
  });

  it('opens an item\'s movements from the URL, newest first', async () => {
    await show({
      view: view({
        movements: {
          itemId: ID(10),
          rows: [
            { id: 'm3', businessDate: '2027-01-10', store: 'Main store', kind: 'issue_return', department: 'kitchen', quantity: '1', valueMinor: '12500', balance: '12.5', reason: 'Unopened', by: 'Sita' },
            { id: 'm2', businessDate: '2027-01-10', store: 'Main store', kind: 'issue', department: 'kitchen', quantity: '-8.5', valueMinor: '-106250', balance: '11.5', reason: null, by: 'Sita' },
            { id: 'm1', businessDate: '2027-01-09', store: 'Main store', kind: 'receipt', department: null, quantity: '20', valueMinor: '250000', balance: '20', reason: null, by: 'Sita' },
          ],
        },
      }),
    });
    const dialog = page.getByRole('dialog');

    await expect.element(dialog.getByRole('heading', { name: 'Rice' })).toBeVisible();
    await expect.element(dialog.getByText('Issued to Kitchen')).toBeVisible();
    await expect.element(dialog.getByText('Returned by Kitchen')).toBeVisible();
    await expect.element(dialog.getByText('−8.5')).toBeVisible();
    await expect.element(dialog.getByText('+20')).toBeVisible();
    await expect.element(dialog.getByText('12.5 left')).toBeVisible();
  });

  it('asks a new property to set up its stores first', async () => {
    const saveStore = ok({ id: ID(1) });
    await show({ view: view({ stores: [], items: [], counts: [] }), saveStore });

    await expect.element(page.getByText('No stores yet')).toBeVisible();

    await page.getByRole('button', { name: 'Manage stores' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'New store' }).fill('Main store');
    await dialog.getByRole('button', { name: 'Add store' }).click();

    await vi.waitFor(() => expect(saveStore).toHaveBeenCalledOnce());

    expect(saveStore.mock.calls[0]![0].input).toEqual({ id: null, name: 'Main store', nameNe: null, isActive: true });
  });

  it('reads in Nepali', async () => {
    await show({}, 'ne');

    await expect.element(page.getByRole('link', { name: 'चामल' })).toBeVisible();
    await expect.element(page.getByText('कम', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'सामान निकासा' })).toBeVisible();
  });
});

describe('the count screen (Unit 15.4)', () => {
  const sheet: CountSheetView = { store: { id: ID(1), name: 'Main store' }, items: [{ id: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', expected: '0' }, { id: ID(10), name: 'Rice', nameNe: null, unit: 'kg', expected: '70' }], others: [{ id: ID(12), name: 'Vinegar', nameNe: 'सिरका', unit: 'litre' }, { id: ID(13), name: 'Salt', nameNe: null, unit: 'packet' }] };

  it('shows each difference as it is typed, asks why, and sends only what was counted', async () => {
    const count = ok({ id: ID(40) });
    await render(wrap(<StockCount sheet={sheet} base={base} property={property} count={count} />));

    await page.getByLabelText('Rice').fill('68');

    await expect.element(page.getByRole('cell', { name: '−2' })).toBeVisible();
    await expect.element(page.getByText('1 items differ: say why (spillage, theft, not recorded).')).toBeVisible();

    await page.getByLabelText(/^Why it differs/).fill('Month-end count');
    await page.getByRole('button', { name: 'Save the count (1 items)' }).click();

    await vi.waitFor(() => expect(count).toHaveBeenCalledOnce());

    expect(count.mock.calls[0]![0].input).toEqual({ storeId: ID(1), reason: 'Month-end count', lines: [{ itemId: ID(10), counted: '68' }] });
    expect(router.push).toHaveBeenCalledWith(base);
  });

  it('lists only the store\'s own items, and adds one found on its shelves from a search', async () => {
    const count = ok({ id: ID(40) });
    await render(wrap(<StockCount sheet={sheet} base={base} property={property} count={count} />));

    await expect.element(page.getByRole('row')).toHaveLength(3);
    await expect.element(page.getByLabelText('Vinegar')).not.toBeInTheDocument();

    await page.getByRole('combobox', { name: 'Found something else here?' }).click();
    await userEvent.keyboard('सिरका');
    await page.getByRole('option', { name: /^Vinegar/ }).click();

    // A new row expecting 0, focused to type what's there
    await expect.element(page.getByLabelText('Vinegar')).toHaveFocus();

    await userEvent.keyboard('3');

    await expect.element(page.getByRole('cell', { name: '+3' })).toBeVisible();

    await page.getByLabelText(/^Why it differs/).fill('Found in the bar');
    await page.getByRole('button', { name: 'Save the count (1 items)' }).click();

    await vi.waitFor(() => expect(count).toHaveBeenCalledOnce());

    expect(count.mock.calls[0]![0].input).toEqual({ storeId: ID(1), reason: 'Found in the bar', lines: [{ itemId: ID(12), counted: '3' }] });
  });

  it('says when a store hasn\'t held anything, with the search to add what is found', async () => {
    await render(wrap(<StockCount sheet={{ ...sheet, store: { id: ID(2), name: 'Bar' }, items: [] }} base={base} property={property} count={ok()} />));

    await expect.element(page.getByText('Bar hasn\'t held anything yet. Add what you find on its shelves below.')).toBeVisible();
    await expect.element(page.getByRole('combobox', { name: 'Found something else here?' })).toBeVisible();
  });
});

describe('how Stores works', () => {
  it('opens from the question mark beside the title, naming the page\'s own buttons', async () => {
    await render(wrap(<StoresHelp />));
    await page.getByRole('button', { name: 'How Stores works' }).click();
    const sheet = page.getByRole('dialog', { name: 'How Stores works' });

    await expect.element(sheet.getByRole('heading', { name: 'In five steps' })).toBeVisible();
    await expect.element(sheet.getByRole('listitem').filter({ hasText: 'Stock goes out' })).toHaveTextContent('Issue stock to a department');
    await expect.element(sheet.getByText('Manage stores').first()).toBeVisible();
    await expect.element(sheet.getByText('Average cost', { exact: true })).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect.element(sheet).not.toBeInTheDocument();
  });

  it('opens with the ? key, but not while typing in a field', async () => {
    await render(wrap(
      <>
        <input aria-label="Search" />
        <StoresHelp />
      </>,
    ));
    await page.getByRole('textbox', { name: 'Search' }).click();
    await userEvent.keyboard('?');

    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('?');

    await expect.element(page.getByRole('dialog', { name: 'How Stores works' })).toBeVisible();
  });

  it('reads in Nepali, as a link in an empty state', async () => {
    await render(wrap(<StoresHelp trigger="link" />, 'ne'));
    await page.getByRole('button', { name: 'भण्डारले कसरी काम गर्छ' }).click();

    await expect.element(page.getByRole('heading', { name: 'पाँच चरणमा' })).toBeVisible();
    await expect.element(page.getByText('सामान निकासा').first()).toBeVisible();
  });
});
