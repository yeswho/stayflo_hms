import type { MenuActions, MenuCategoryView, MenuChargeCodeView, MenuItemView } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { MenuWorkspace } from './MenuWorkspace';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: (props: { 'href': string; 'children': React.ReactNode; 'className'?: string; 'aria-label'?: string }) => <a href={props.href} className={props.className} aria-label={props['aria-label']}>{props.children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const MAINS = '00000000-0000-4000-8000-0000000000c1';
const DRINKS = '00000000-0000-4000-8000-0000000000c2';
const FOOD = '00000000-0000-4000-8000-0000000000f1';
const BEV = '00000000-0000-4000-8000-0000000000f2';
const MOMO = '00000000-0000-4000-8000-0000000000a1';

const categories: MenuCategoryView[] = [
  { id: MAINS, name: 'Mains', nameNe: 'मुख्य परिकार', kind: 'room_service', sort: 1, isActive: true },
  { id: DRINKS, name: 'Drinks', nameNe: null, kind: 'room_service', sort: 2, isActive: true },
];
const chargeCodes: MenuChargeCodeView[] = [
  { id: BEV, code: 'BEV', name: 'Beverage', isActive: true },
  { id: FOOD, code: 'FOOD', name: 'Food', isActive: true },
];
const base = { nameNe: null, description: '', descriptionNe: null, code: null, sort: 0, isActive: true, isAvailable: true, isVeg: false };
const items: MenuItemView[] = [
  { ...base, id: MOMO, categoryId: MAINS, name: 'Chicken momo', nameNe: 'कुखुराको मःम', code: 'MOMO-C', chargeCodeId: FOOD, priceMinor: '45000', avgPrepMinutes: 20 },
  { ...base, id: '00000000-0000-4000-8000-0000000000a2', categoryId: MAINS, name: 'Dal bhat', chargeCodeId: FOOD, priceMinor: '65000', avgPrepMinutes: 25, isVeg: true, isAvailable: false },
  { ...base, id: '00000000-0000-4000-8000-0000000000a3', categoryId: DRINKS, name: 'Masala tea', chargeCodeId: BEV, priceMinor: '12050', avgPrepMinutes: 5, isVeg: true },
];

const ok = (data: unknown = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const actionsWith = (overrides: Partial<MenuActions> = {}): MenuActions => ({
  createCategory: ok({ id: 'new' }),
  updateCategory: ok(),
  setCategoryActive: ok(),
  createItem: ok({ id: 'new' }),
  updateItem: ok(),
  setItemActive: ok(),
  ...overrides,
});

function renderMenu(props: Partial<Parameters<typeof MenuWorkspace>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MenuWorkspace property={property} currency="NPR" categories={categories} items={items} chargeCodes={chargeCodes} onChanged={onChanged} {...props} />
    </NextIntlClientProvider>,
  );
  return onChanged;
}

describe('MenuWorkspace (Unit 5.2)', () => {
  it('lists categories and items by category with price, prep time and marks, read-only without actions', async () => {
    renderMenu();

    await expect.element(page.getByRole('row', { name: /Mains/ }).first()).toHaveTextContent('Mainsमुख्य परिकार2');
    await expect.element(page.getByRole('row', { name: /Chicken momo/ })).toHaveTextContent('Chicken momoकुखुराको मःमMOMO-CFOOD20 min450.00');
    await expect.element(page.getByRole('row', { name: /Dal bhat/ })).toHaveTextContent('Dal bhatVegSold out');
    await expect.element(page.getByRole('row', { name: /Masala tea/ })).toHaveTextContent('120.50');
    await expect.element(page.getByRole('button', { name: /Add|Edit|sold out/ }).first()).not.toBeInTheDocument();
  });

  it('adds an item with the price as typed, billed as food by default', async () => {
    const actions = actionsWith();
    const onChanged = renderMenu({ actions });

    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByLabelText('Name', { exact: true }).fill('Veg momo');
    await page.getByLabelText('Price (NPR)').fill('380');
    await page.getByLabelText('Vegetarian').click();
    await page.getByLabelText('Code').fill('momo-v');
    await page.getByRole('button', { name: 'Add item' }).last().click();

    expect(actions.createItem).toHaveBeenCalledWith(expect.objectContaining({
      ...property,
      input: expect.objectContaining({ categoryId: MAINS, name: 'Veg momo', price: '380', chargeCodeId: FOOD, avgPrepMinutes: 15, isVeg: true, code: 'MOMO-V' }),
    }));
    await expect.element(page.getByRole('status')).toHaveTextContent('Item added.');
    expect(onChanged).toHaveBeenCalled();
  });

  it('explains the server\'s refusals on the field, and checks the price before sending', async () => {
    const actions = actionsWith({ createItem: vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { chargeCodeId: ['not_fnb'] } } }) });
    renderMenu({ actions });

    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByLabelText('Name', { exact: true }).fill('Veg momo');
    await page.getByLabelText('Price (NPR)').fill('0');
    await page.getByRole('button', { name: 'Add item' }).last().click();

    await expect.element(page.getByText('A price above 0, like 450 or 325.50.')).toBeVisible();
    expect(actions.createItem).not.toHaveBeenCalled();

    await page.getByLabelText('Price (NPR)').fill('380');
    await page.getByRole('button', { name: 'Add item' }).last().click();

    await expect.element(page.getByText('Choose a food and beverage charge code.')).toBeVisible();
  });

  it('edits an item with its price shown as a decimal, and refuses to switch off a category with items', async () => {
    const actions = actionsWith({ setCategoryActive: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { id: ['has_items'] } } }) });
    renderMenu({ actions });

    await page.getByRole('button', { name: 'Edit Chicken momo' }).click();

    await expect.element(page.getByLabelText('Price (NPR)')).toHaveValue('450.00');

    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'Edit Mains' }).click();
    await page.getByRole('button', { name: 'Switch off' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Switch off this category\'s items, or move them, first.');
  });

  it('gives the kitchen the sold-out switch and nothing else', async () => {
    const setAvailability = ok({ available: false });
    renderMenu({ setAvailability });

    await expect.element(page.getByRole('button', { name: 'Add item' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Mark Chicken momo sold out' }).click();

    expect(setAvailability).toHaveBeenCalledWith(expect.objectContaining({ input: { id: MOMO, available: false } }));
    await expect.element(page.getByRole('status')).toHaveTextContent('Chicken momo is marked sold out.');
    await expect.element(page.getByRole('button', { name: 'Put Dal bhat back on the menu' })).toBeInTheDocument();
  });

  it('teaches the first step on an empty menu', async () => {
    renderMenu({ categories: [], items: [], actions: actionsWith() });

    await expect.element(page.getByText('Start with a category such as Breakfast, Mains or Drinks, then add its dishes.')).toBeVisible();
    await expect.element(page.getByRole('heading', { name: /Items/ })).not.toBeInTheDocument();
  });

  it('shows each dish\'s food cost by its recipe, linking to it, and offers a recipe where there is none (Unit 15.5)', async () => {
    await page.viewport(1280, 800);
    renderMenu({ foodCost: { costs: { [MOMO]: { costMinor: '9000', foodCostBps: 2000, incomplete: false } }, recipesHref: '/stores/recipes' } });

    await expect.element(page.getByRole('columnheader', { name: 'Food cost' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Chicken momo: food cost, portion costs NPR 90.00. Open the recipe' })).toHaveAttribute('href', `/stores/recipes?item=${MOMO}`);
    await expect.element(page.getByRole('link', { name: 'Chicken momo: food cost, portion costs NPR 90.00. Open the recipe' })).toHaveTextContent('20%');
    await expect.element(page.getByRole('link', { name: 'Add recipe' }).first()).toBeVisible();
  });
});
