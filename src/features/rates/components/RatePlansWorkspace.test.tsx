import type { RatePlanRow } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { RatePlansWorkspace } from './RatePlansWorkspace';

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const BAR = '00000000-0000-4000-8000-0000000000b1';
const NREF = '00000000-0000-4000-8000-0000000000b2';
const RACK = '00000000-0000-4000-8000-0000000000b3';
const FREE_1_DAY = { type: 'free_until' as const, before: { value: 1, unit: 'days' as const }, fee: { type: 'first_night' as const } };

const plans: RatePlanRow[] = [
  { id: BAR, code: 'BAR', name: 'Best available', parentId: null, derivation: 'none', mealPlan: 'CP', taxInclusive: false, bookableOnline: false, isPrivate: false, sort: 0, isActive: true, pricing: { kind: 'base' }, cancellationPolicy: FREE_1_DAY },
  { id: NREF, code: 'NREF', name: 'Non-refundable', parentId: BAR, derivation: 'percent', mealPlan: 'CP', taxInclusive: false, bookableOnline: false, isPrivate: false, sort: 0, isActive: true, pricing: { kind: 'percent', parentId: BAR, percent: '-10' }, cancellationPolicy: { type: 'non_refundable' } },
  { id: RACK, code: 'RACK', name: 'Rack rate', parentId: null, derivation: 'none', mealPlan: 'EP', taxInclusive: true, bookableOnline: false, isPrivate: false, sort: 1, isActive: false, pricing: { kind: 'base' }, cancellationPolicy: { type: 'free_until', before: { value: 48, unit: 'hours' }, fee: { type: 'amount', amount: '1500.00' } } },
];

function renderWorkspace(props: Partial<Parameters<typeof RatePlansWorkspace>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RatePlansWorkspace property={property} plans={plans} currency="NPR" onChanged={onChanged} {...props} />
    </NextIntlClientProvider>,
  );
  return onChanged;
}

const actions = (overrides: Record<string, unknown> = {}) => ({
  createRatePlan: vi.fn().mockResolvedValue({ ok: true, data: { id: 'new' } }),
  updateRatePlan: vi.fn().mockResolvedValue({ ok: true, data: { id: BAR, changed: [] } }),
  setRatePlanActive: vi.fn().mockResolvedValue({ ok: true, data: { id: BAR } }),
  ...overrides,
});

describe('RatePlansWorkspace', () => {
  it('lists base plans with their derived plans, the adjustment, cancellation and tax, read-only without actions', async () => {
    renderWorkspace();

    await expect.element(page.getByRole('rowheader', { name: 'Best available' })).toBeInTheDocument();

    const rows = [...document.querySelectorAll('tbody tr')].map(row => row.textContent);

    expect(rows[0]).toContain('Base plan');
    expect(rows[0]).toContain('Free until 1 day before, then first night');
    expect(rows[1]).toContain('Follows BAR −10 %');
    expect(rows[1]).toContain('Non-refundable');
    expect(rows[2]).toContain('Free until 48 hours before, then NPR 1,500.00');
    expect(rows[2]).toContain('Inactive');
    expect(rows[2]).toContain('Included');

    await expect.element(page.getByRole('button', { name: 'Add rate plan' })).not.toBeInTheDocument();
  });

  it('creates a plan that follows BAR at 10 % less, non-refundable, sold on the website', async () => {
    const a = actions();
    const onChanged = renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Add rate plan' }).click();
    await userEvent.fill(page.getByLabelText('Code'), 'web');
    await userEvent.fill(page.getByLabelText('Name'), 'Web special');
    await page.getByLabelText('Follows another plan').click();
    await userEvent.fill(page.getByLabelText('Adjustment value'), '10');
    await page.getByLabelText('Non-refundable').click();
    await page.getByLabelText('Sell on the hotel website').click();
    await page.getByRole('button', { name: 'Create rate plan' }).click();

    expect(a.createRatePlan).toHaveBeenCalledWith(expect.objectContaining({
      ...property,
      input: {
        code: 'WEB',
        name: 'Web special',
        mealPlan: 'EP',
        taxInclusive: false,
        bookableOnline: true,
        isPrivate: false,
        sort: 0,
        pricing: { kind: 'percent', parentId: BAR, percent: '-10' },
        cancellationPolicy: { type: 'non_refundable' },
      },
    }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Rate plan created.');

    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('keeps a negotiated rate off the website (Unit 12.2)', async () => {
    const a = actions();
    renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Add rate plan' }).click();
    await userEvent.fill(page.getByLabelText('Code'), 'agt');
    await userEvent.fill(page.getByLabelText('Name'), 'Agency net');
    await page.getByLabelText('Sell on the hotel website').click();
    await page.getByLabelText(/^Negotiated rate/).click();

    await expect.element(page.getByLabelText('Sell on the hotel website')).toBeDisabled();
    await expect.element(page.getByLabelText('Sell on the hotel website')).not.toBeChecked();

    await page.getByRole('button', { name: 'Create rate plan' }).click();

    expect(a.createRatePlan).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ code: 'AGT', isPrivate: true, bookableOnline: false }) }));
  });

  it('checks the adjustment and the deadline before calling the server', async () => {
    const a = actions();
    renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Add rate plan' }).click();
    await userEvent.fill(page.getByLabelText('Code'), 'CORP');
    await userEvent.fill(page.getByLabelText('Name'), 'Corporate');
    await page.getByLabelText('Follows another plan').click();
    await userEvent.fill(page.getByLabelText('Adjustment value'), '100');
    await userEvent.fill(page.getByLabelText('Free until'), '0');
    await page.getByRole('button', { name: 'Create rate plan' }).click();

    await expect.element(page.getByText('A percentage above 0 and below 100, with up to two decimals.')).toBeInTheDocument();
    await expect.element(page.getByText('A whole number from 1 to 365.')).toBeInTheDocument();
    await expect.element(page.getByLabelText('Adjustment value')).toHaveAttribute('aria-invalid', 'true');

    expect(a.createRatePlan).not.toHaveBeenCalled();
  });

  it('keeps a plan that others follow a base plan, and explains why it can\'t be deactivated', async () => {
    const a = actions({
      setRatePlanActive: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { active: ['has_active_children'] } } }),
    });
    renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Edit rate plan BAR' }).click();

    await expect.element(page.getByLabelText('Follows another plan')).toBeDisabled();
    await expect.element(page.getByText('Other plans follow this one, so it stays a base plan.')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Deactivate' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Active plans follow this one. Deactivate them first.');
  });

  it('teaches the first step when there are no plans', async () => {
    renderWorkspace({ plans: [], actions: actions() });

    await expect.element(page.getByText('No rate plans yet')).toBeInTheDocument();
    await expect.element(page.getByText(/Start with a base plan such as BAR/)).toBeInTheDocument();
  });
});
