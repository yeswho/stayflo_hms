import type { PricingRulesData } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { PricingRules } from './PricingRules';
import '@/styles/global.css';

// The pricing rules page (Unit 12.3): rules per base plan, a preview before switching one on, limits.

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ok = (data: unknown) => vi.fn().mockResolvedValue({ ok: true, data });
const property = { propertySlug: 'pokhara', propertyId: ID(99) };

const data: PricingRulesData = {
  businessDate: '2026-12-07',
  plans: [{ id: ID(1), code: 'BAR', name: 'Best available', floor: '20', ceiling: '' }],
  types: [{ id: ID(10), code: 'DLX', name: 'Deluxe' }, { id: ID(11), code: 'STD', name: 'Standard' }],
  rules: [
    { id: ID(20), ratePlanId: ID(1), roomTypeId: null, name: 'Busy nights', kind: 'occupancy', min: 80, max: null, adjustment: '10', isActive: true },
    { id: ID(21), ratePlanId: ID(1), roomTypeId: ID(11), name: 'Last minute', kind: 'lead_time', min: null, max: 3, adjustment: '-5', isActive: false },
  ],
};
const actions = () => ({ save: ok({ id: ID(22), repriced: 0 }), setActive: ok({ id: ID(21), repriced: 4 }), remove: ok({ id: ID(20), repriced: 2 }), setLimits: ok({ id: ID(1), repriced: 3 }) });

describe('pricing rules', () => {
  it('lists each plan\'s rules with when they apply, and its limits', async () => {
    await page.viewport(1280, 800);
    await render(wrap(<PricingRules data={data} property={property} currency="NPR" actions={actions()} preview={vi.fn()} onChanged={vi.fn()} />));

    await expect.element(page.getByRole('cell', { name: 'Occupancy 80 % or more', exact: true })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Up to 3 days before the night', exact: true })).toBeVisible();
    await expect.element(page.getByText('−5 %', { exact: true })).toBeVisible();
    await expect.element(page.getByText(/Falls at most 20 % · no upper limit/)).toBeVisible();
  });

  it('previews what switching a rule on changes, then switches it on', async () => {
    const a = actions();
    const preview = vi.fn().mockResolvedValue({ nights: 60, rows: [{ night: '2026-12-08', roomType: 'STD', before: '10000.00', after: '9500.00', afterBps: -500, occupancy: 25, leadDays: 1 }] });
    const onChanged = vi.fn();
    await render(wrap(<PricingRules data={data} property={property} currency="NPR" actions={a} preview={preview} onChanged={onChanged} />));

    await page.getByRole('button', { name: 'Preview and switch on Last minute' }).click();

    await expect.element(page.getByText(/1 price changes in the next 60 nights/)).toBeVisible();
    await expect.element(page.getByText('NPR 9,500', { exact: true })).toBeVisible();

    expect(preview).toHaveBeenCalledWith(ID(21), true);
    expect(a.setActive).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Switch on', exact: true }).click();

    expect(a.setActive).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(21), active: true } }));
    await expect.element(page.getByText('Last minute is on. 4 prices changed.')).toBeVisible();
    expect(onChanged).toHaveBeenCalled();
  });

  it('adds a rule for one room type, starting off', async () => {
    const a = actions();
    await render(wrap(<PricingRules data={data} property={property} currency="NPR" actions={a} preview={vi.fn()} onChanged={vi.fn()} />));

    await page.getByRole('button', { name: 'Add a rule to BAR' }).click();
    await page.getByLabelText(/^Name/).fill('Early bird');
    await page.getByLabelText('Room type', { exact: true }).selectOptions('DLX · Deluxe');
    await page.getByRole('radio', { name: /Days before the night/ }).click();
    await page.getByLabelText('From', { exact: true }).fill('60');
    await page.getByLabelText('Adjustment').selectOptions('Lower prices by');
    await page.getByLabelText('Percentage').fill('10');
    await page.getByRole('button', { name: 'Add rule', exact: true }).click();

    expect(a.save).toHaveBeenCalledWith(expect.objectContaining({ input: { id: null, ratePlanId: ID(1), roomTypeId: ID(10), name: 'Early bird', kind: 'lead_time', min: 60, max: null, adjustment: '-10' } }));
    await expect.element(page.getByText(/Early bird added. It's off/)).toBeVisible();
  });

  it('explains a rule without bounds, and deletes only after a second press', async () => {
    const a = actions();
    await render(wrap(<PricingRules data={data} property={property} currency="NPR" actions={a} preview={vi.fn()} onChanged={vi.fn()} />));

    await page.getByRole('button', { name: 'Add a rule to BAR' }).click();
    await page.getByLabelText(/^Name/).fill('Nothing');
    await page.getByLabelText('Percentage').fill('5');
    await page.getByRole('button', { name: 'Add rule', exact: true }).click();

    await expect.element(page.getByText(/Enter whole percentages from 0 to 100, at least one/).first()).toBeVisible();

    expect(a.save).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'Delete Busy nights' }).click();

    expect(a.remove).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Confirm: delete Busy nights' }).click();

    expect(a.remove).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(20) } }));
  });

  it('is read-only without the right to change rates', async () => {
    await render(wrap(<PricingRules data={data} property={property} currency="NPR" actions={null} preview={vi.fn()} onChanged={vi.fn()} />));

    await expect.element(page.getByText('Busy nights')).toBeVisible();

    expect(page.getByRole('button', { name: /Add a rule/ }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: /Edit the limits/ }).elements()).toHaveLength(0);
  });
});
