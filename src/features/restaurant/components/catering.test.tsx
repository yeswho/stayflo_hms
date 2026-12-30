import type { CateringMeal } from './CateringBoard';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import en from '@/locales/en.json';
import { CateringBoard } from './CateringBoard';
import { KitchenSides } from './KitchenSides';
import '@/styles/global.css';

// The kitchen's catering side (Unit 14.4, FR-27.4).

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const NOW = '2026-12-07T06:30:00.000Z';
const meal = (id: string, status: CateringMeal['status'], extra: Partial<CateringMeal> = {}): CateringMeal => ({
  id,
  eventNo: 14,
  eventName: 'Training by NGO X',
  venue: 'Everest Hall',
  time: '12:30',
  serveAt: '2099-12-07T06:45:00.000Z',
  name: 'Veg lunch buffet',
  plates: 55,
  served: null,
  note: '10 without onion and garlic',
  status,
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={en}>{node}</NextIntlClientProvider>;

describe('catering side (Unit 14.4)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('labels each meal as an event order in its lane, and serves it with the plates served', async () => {
    const move = vi.fn().mockResolvedValue({ ok: true, data: {} });
    const meals = [meal('a', 'pending'), meal('b', 'ready', { time: '10:30', serveAt: '2026-12-07T04:45:00.000Z', name: 'Tea and cookies', plates: 50, note: null }), meal('c', 'served', { served: 48 })];
    await render(wrap(<CateringBoard property={property} board={{ now: NOW, meals }} canPrepare move={move} />));
    const toCook = page.getByRole('region', { name: /To cook/ });

    await expect.element(toCook.getByRole('article')).toHaveTextContent(/EVENT 14.*Everest Hall.*12:30.*Training by NGO X.*55 plates · Veg lunch buffet.*10 without onion and garlic/);
    await expect.element(page.getByText('1 meal served today, 48 plates.')).toBeVisible();
    // Tea was due at 10:30 and is still waiting to be served: not late once ready
    await expect.element(page.getByRole('region', { name: /Ready to serve/ }).getByText('Due')).not.toBeInTheDocument();

    await toCook.getByRole('button', { name: /Start/ }).click();

    expect(move.mock.calls[0]![0].input).toEqual({ id: 'a', to: 'preparing' });

    await page.getByRole('region', { name: /Ready to serve/ }).getByRole('button', { name: /Served/ }).click();

    await expect.element(page.getByLabelText('Plates served for EVENT 14')).toHaveValue(50);

    await page.getByLabelText('Plates served for EVENT 14').fill('47');
    await page.getByRole('button', { name: 'Served', exact: true }).click();

    expect(move.mock.calls[1]![0].input).toEqual({ id: 'b', to: 'served', served: 47 });
  });

  it('shows the cooks\' board without the buttons to someone who only reads it', async () => {
    await render(wrap(<CateringBoard property={property} board={{ now: NOW, meals: [meal('a', 'pending')] }} canPrepare={false} move={vi.fn()} />));

    await expect.element(page.getByRole('article')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Start/ })).not.toBeInTheDocument();
  });

  it('switches between room service and catering, remembers the side, and counts what waits on the other', async () => {
    const screen = await render(wrap(<KitchenSides waiting={{ room_service: 3, catering: 2 }} roomService={<p>Room service board</p>} catering={<p>Catering board</p>} />));

    await expect.element(page.getByText('Room service board')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Catering/ })).toHaveTextContent('Catering2 waiting');

    await page.getByRole('button', { name: /Catering/ }).click();

    await expect.element(page.getByText('Catering board')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Catering/ })).toHaveAttribute('aria-pressed', 'true');
    await expect.element(page.getByRole('button', { name: /Room service/ })).toHaveTextContent('Room service3 waiting');

    expect(window.localStorage.getItem('stayflo.kitchen.side')).toBe('catering');

    // The same device opens on the side it was left on
    await screen.unmount();
    await render(wrap(<KitchenSides waiting={{ room_service: 0, catering: 0 }} roomService={<p>Room service board</p>} catering={<p>Catering board</p>} />));

    await expect.element(page.getByText('Catering board')).toBeVisible();
  });
});
