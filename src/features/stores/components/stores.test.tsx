import type { CountSheetView, StockItemRow, StoresView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { StockCount } from './StockCount';
import { Stores } from './Stores';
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
  ...extra,
});

const show = (props: Partial<Parameters<typeof Stores>[0]> = {}, locale: 'en' | 'ne' = 'en') =>
  render(wrap(
    <Stores view={view()} currency="NPR" base={base} property={property} saveStore={ok()} saveItem={ok()} opening={ok()} issue={ok()} transfer={ok()} waste={ok()} canCount canRequests {...props} />,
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
    await expect.element(page.getByRole('link', { name: 'Rice' })).toBeVisible();
  });

  it('issues from a store, showing what it holds, and explains the server\'s refusal', async () => {
    const issue = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '12.5'] } } });
    await show({ issue });
    await page.getByRole('button', { name: 'Issue stock' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText('Item', { exact: true }).selectOptions(ID(10));

    await expect.element(dialog.getByText('The store holds 12.5 kg.')).toBeVisible();

    await dialog.getByLabelText('Quantity (kg)').fill('15');
    await dialog.getByLabelText('Department').selectOptions('events');
    await dialog.getByRole('button', { name: 'Issue', exact: true }).click();

    await vi.waitFor(() => expect(issue).toHaveBeenCalledOnce());

    expect(issue.mock.calls[0]![0].input).toEqual({ storeId: ID(1), department: 'events', note: null, lines: [{ itemId: ID(10), quantity: '15' }] });

    await expect.element(dialog.getByText('The store holds only 12.5.')).toBeVisible();
  });

  it('opens an item\'s movements from the URL, newest first', async () => {
    await show({
      view: view({
        movements: {
          itemId: ID(10),
          rows: [
            { id: 'm2', businessDate: '2027-01-10', store: 'Main store', kind: 'issue', department: 'kitchen', quantity: '-7.5', valueMinor: '-93750', balance: '12.5', reason: null, by: 'Sita' },
            { id: 'm1', businessDate: '2027-01-09', store: 'Main store', kind: 'receipt', department: null, quantity: '20', valueMinor: '250000', balance: '20', reason: null, by: 'Sita' },
          ],
        },
      }),
    });
    const dialog = page.getByRole('dialog');

    await expect.element(dialog.getByRole('heading', { name: 'Rice' })).toBeVisible();
    await expect.element(dialog.getByText('Issued to Kitchen')).toBeVisible();
    await expect.element(dialog.getByText('−7.5')).toBeVisible();
    await expect.element(dialog.getByText('+20')).toBeVisible();
    await expect.element(dialog.getByText('12.5 left')).toBeVisible();
  });

  it('asks a new property to set up its stores first', async () => {
    const saveStore = ok({ id: ID(1) });
    await show({ view: view({ stores: [], items: [], counts: [] }), saveStore });

    await expect.element(page.getByText('No stores yet')).toBeVisible();

    await page.getByRole('button', { name: 'Stores' }).click();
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
  const sheet: CountSheetView = { store: { id: ID(1), name: 'Main store' }, items: [{ id: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', expected: '0' }, { id: ID(10), name: 'Rice', nameNe: null, unit: 'kg', expected: '70' }] };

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
});
