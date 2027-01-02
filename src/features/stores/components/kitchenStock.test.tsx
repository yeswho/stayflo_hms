import type { RecipesView, RequisitionRow, RequisitionsView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { Recipes } from './Recipes';
import { Requisitions } from './Requisitions';
import '@/styles/global.css';

// Kitchen stock (Unit 15.5): the kitchen asks a store, the storekeeper issues a request in part (filled with
// what can go, capped by what the store holds) or closes it with a reason; a dish's recipe costs it as it is
// typed; Nepali.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });

const waiting: RequisitionRow = {
  id: ID(40),
  storeId: ID(1),
  store: 'Main store',
  status: 'part_issued',
  note: 'For the wedding lunch',
  createdAt: '2027-01-10T03:15:00Z',
  requestedBy: 'Dipak Rai',
  mine: true,
  closeReason: null,
  lines: [
    { itemId: ID(10), name: 'Rice', nameNe: 'चामल', unit: 'kg', requested: '12', issued: '4' },
    { itemId: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', requested: '2', issued: '0' },
  ],
};
const view = (extra: Partial<RequisitionsView> = {}): RequisitionsView => ({
  stores: [{ id: ID(1), name: 'Main store', nameNe: null }, { id: ID(2), name: 'Bar', nameNe: null }],
  items: [
    { id: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', held: [{ storeId: ID(1), quantity: '10' }] },
    { id: ID(10), name: 'Rice', nameNe: 'चामल', unit: 'kg', held: [{ storeId: ID(1), quantity: '5' }] },
  ],
  waiting: [waiting],
  recent: [{ ...waiting, id: ID(41), status: 'closed', closeReason: 'No oil until Friday', lines: [{ ...waiting.lines[1]!, requested: '1' }] }],
  ...extra,
});
const show = (props: Partial<Parameters<typeof Requisitions>[0]> = {}, locale: 'en' | 'ne' = 'en') =>
  render(wrap(<Requisitions view={view()} timezone="Asia/Kathmandu" property={property} request={null} withdraw={null} issue={ok({ status: 'issued' })} close={ok()} {...props} />, locale));

describe('stock requests (Unit 15.5)', () => {
  it('shows what is waiting, with what was asked and what came', async () => {
    await show();

    await expect.element(page.getByText('Part issued: the rest is waiting')).toBeVisible();
    await expect.element(page.getByText('4 came')).toBeVisible();
    await expect.element(page.getByText('No oil until Friday', { exact: false })).toBeVisible();
    await expect.element(page.getByText('09:00', { exact: false }).first()).toBeVisible();
  });

  it('issues what is still to come, capped by what the store holds, and explains a refusal', async () => {
    const issue = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'lines.0.quantity': ['over_balance', '4'] } } });
    await show({ issue });
    await page.getByRole('button', { name: 'Issue', exact: true }).click();
    const dialog = page.getByRole('dialog');

    // 8 kg of rice still to come but 5 in the store; all 2 litres of oil
    await expect.element(dialog.getByLabelText('Rice')).toHaveValue('5');
    await expect.element(dialog.getByLabelText('Cooking oil')).toHaveValue('2');

    await dialog.getByRole('button', { name: 'Issue', exact: true }).click();

    await vi.waitFor(() => expect(issue).toHaveBeenCalledOnce());

    expect(issue.mock.calls[0]![0].input).toEqual({ requisitionId: ID(40), lines: [{ itemId: ID(10), quantity: '5' }, { itemId: ID(11), quantity: '2' }] });

    await expect.element(dialog.getByText('The store holds only 4.')).toBeVisible();
  });

  it('closes a request only with a reason', async () => {
    const close = ok({ status: 'closed' });
    await show({ close });
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: /^Reason/ }).fill('No more rice until Friday');
    await dialog.getByRole('button', { name: 'Close request' }).click();

    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());

    expect(close.mock.calls[0]![0].input).toEqual({ requisitionId: ID(40), reason: 'No more rice until Friday' });
  });

  it('lets the kitchen ask a store, showing what it holds', async () => {
    const request = ok({ id: ID(42) });
    await show({ request, issue: null, close: null, withdraw: ok(), view: view({ waiting: [], recent: [] }) });

    await expect.element(page.getByText('Nothing is waiting.')).toBeVisible();

    await page.getByRole('button', { name: 'Ask the store' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText('Item', { exact: true }).click();
    await userEvent.keyboard('ric');
    await page.getByRole('option', { name: /^Rice/ }).click();

    await expect.element(dialog.getByText('The store holds 5 kg.')).toBeVisible();

    await dialog.getByLabelText('Quantity (kg)').fill('8');
    await dialog.getByRole('button', { name: 'Send request' }).click();

    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());

    expect(request.mock.calls[0]![0].input).toEqual({ storeId: ID(1), note: null, lines: [{ itemId: ID(10), quantity: '8' }] });
  });

  it('reads in Nepali', async () => {
    await show({}, 'ne');

    await expect.element(page.getByRole('heading', { name: /बाँकी/ })).toBeVisible();
    await expect.element(page.getByText('चामल').first()).toBeVisible();
  });
});

describe('recipes and food cost (Unit 15.5)', () => {
  const recipes = (extra: Partial<RecipesView> = {}): RecipesView => ({
    dishes: [
      { menuItemId: ID(20), name: 'Dal bhat', nameNe: 'दाल भात', category: 'Mains', categoryNe: null, catering: false, isActive: true, priceMinor: '65000', recipe: { portions: 10, costMinor: '2150', foodCostBps: 331, incomplete: false, lines: 2 } },
      { menuItemId: ID(21), name: 'Buffet lunch', nameNe: null, category: 'Banquet', categoryNe: null, catering: true, isActive: true, priceMinor: '120000', recipe: null },
    ],
    items: [
      { id: ID(10), name: 'Rice', nameNe: null, unit: 'kg', isActive: true, unitCostMinor: '11000' },
      { id: ID(11), name: 'Cooking oil', nameNe: null, unit: 'litre', isActive: true, unitCostMinor: '25000' },
    ],
    open: null,
    ...extra,
  });

  it('shows each dish\'s portion cost and food cost, and a dish without a recipe', async () => {
    await render(wrap(<Recipes view={recipes()} currency="NPR" base="/r" property={property} save={ok()} />));

    await expect.element(page.getByText('1 of 2 dishes have a recipe.')).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'NPR 21.50' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: '3.3%' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Buffet lunch' })).toHaveAttribute('href', `/r?item=${ID(21)}`);
    await expect.element(page.getByText('No recipe')).toBeVisible();
  });

  it('works out the portion cost and its share as the recipe is typed, and saves it', async () => {
    const save = ok({ menuItemId: ID(21), removed: false });
    await render(wrap(<Recipes view={recipes({ open: { menuItemId: ID(21), portions: 1, lines: [] } })} currency="NPR" base="/r" property={property} save={save} />));
    const dialog = page.getByRole('dialog');
    await dialog.getByLabelText('Portions it makes', { exact: false }).fill('5');
    await dialog.getByLabelText('Item', { exact: true }).click();
    await userEvent.keyboard('ric');
    await page.getByRole('option', { name: /^Rice/ }).click();
    await dialog.getByLabelText('Quantity (kg)').fill('1');

    // 1 kg at NPR 110 makes 5 plates: NPR 22 a plate, 1.8% of NPR 1,200
    await expect.element(dialog.getByText('NPR 22.00')).toBeVisible();
    await expect.element(dialog.getByText('1.8%')).toBeVisible();

    await dialog.getByRole('button', { name: 'Save recipe' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0].input).toEqual({ menuItemId: ID(21), portions: 5, lines: [{ itemId: ID(10), quantity: '1' }] });
  });
});
