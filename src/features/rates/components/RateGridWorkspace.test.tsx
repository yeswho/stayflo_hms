import type { RateCell, RateGridData } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { RateGridWorkspace } from './RateGridWorkspace';

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const BAR = '00000000-0000-4000-8000-0000000000b1';
const NREF = '00000000-0000-4000-8000-0000000000b2';
const DLX = '00000000-0000-4000-8000-0000000000d1';
const STD = '00000000-0000-4000-8000-0000000000e1';
const NIGHTS = ['2026-12-08', '2026-12-09', '2026-12-10'];
const cell = (price: string | null, restrictions: RateCell['restrictions'] = null): RateCell => ({ price, base: null, ruleBps: 0, locked: false, extraAdult: price && '0.00', extraChild: price && '0.00', restrictions });
const none = { minLos: null, maxLos: null, cta: false, ctd: false, stopSell: false };

const grid: RateGridData = {
  from: NIGHTS[0]!,
  nights: NIGHTS,
  horizonEnd: '2028-12-06',
  currency: 'NPR',
  plans: [
    { id: BAR, code: 'BAR', name: 'Best available', parentCode: null, adjustment: null },
    { id: NREF, code: 'NREF', name: 'Non-refundable', parentCode: 'BAR', adjustment: { kind: 'percent', value: '-10' } },
  ],
  plan: { id: BAR, code: 'BAR', name: 'Best available', parentCode: null, adjustment: null },
  types: [
    { id: STD, code: 'STD', name: 'Standard', nights: { [NIGHTS[0]!]: cell('4000.00'), [NIGHTS[1]!]: cell('4000.00'), [NIGHTS[2]!]: cell(null) } },
    { id: DLX, code: 'DLX', name: 'Deluxe', nights: {
      [NIGHTS[0]!]: cell('5000.00', { ...none, minLos: 2, cta: true }),
      [NIGHTS[1]!]: cell('12500.50'),
      [NIGHTS[2]!]: cell('5000.00', { ...none, stopSell: true }),
    } },
  ],
};

const actions = (overrides: Record<string, unknown> = {}) => ({
  setPrices: vi.fn().mockResolvedValue({ ok: true, data: { cells: 1, repriced: 0 } }),
  setRestrictions: vi.fn().mockResolvedValue({ ok: true, data: { nights: 1, cleared: false } }),
  lockPrices: vi.fn().mockResolvedValue({ ok: true, data: { cells: 1, repriced: 0 } }),
  ...overrides,
});

function renderWorkspace(props: Partial<Parameters<typeof RateGridWorkspace>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RateGridWorkspace
        property={property}
        grid={grid}
        businessDate="2026-12-08"
        calendar="nepal"
        planPicker={<p>plan</p>}
        navigation={<p>nav</p>}
        links={{ ratePlans: <a href="#plans">plans</a>, rooms: <a href="#rooms">rooms</a> }}
        onChanged={onChanged}
        {...props}
      />
    </NextIntlClientProvider>,
  );
  return onChanged;
}

const cellButton = (name: RegExp) => page.getByRole('button', { name });

describe('RateGridWorkspace', () => {
  it('shows grouped prices, missing prices and restriction marks, read-only without actions', async () => {
    renderWorkspace();

    await expect.element(page.getByText('12,500.50', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('min 2 · CTA')).toBeInTheDocument();
    await expect.element(page.getByText('DLX, Tue 8 Dec 2026: NPR 5,000. Minimum stay 2 nights. Closed to arrival.')).toBeInTheDocument();
    await expect.element(page.getByText('STD, Thu 10 Dec 2026: no price.')).toBeInTheDocument();

    expect(document.querySelectorAll('td.text-destructive')).toHaveLength(1);

    await expect.element(page.getByRole('button', { name: 'Edit prices' })).not.toBeInTheDocument();

    expect(document.querySelectorAll('td button')).toHaveLength(0);
  });

  it('edits a price in the cell: Enter saves that one night and room type', async () => {
    const a = actions();
    const onChanged = renderWorkspace({ actions: a });

    await cellButton(/^STD, Thu 10 Dec 2026: no price/).click();
    await userEvent.keyboard('6500{Enter}');

    expect(a.setPrices).toHaveBeenCalledWith({
      ...property,
      input: { ratePlanId: BAR, roomTypeIds: [STD], from: '2026-12-10', to: '2026-12-10', weekdays: [0, 1, 2, 3, 4, 5, 6], change: { mode: 'set', amount: '6500.00', extraAdult: '', extraChild: '' } },
    });

    // The cell shows the new price at once and keeps focus for the next keystroke
    await expect.element(cellButton(/^STD, Thu 10 Dec 2026: NPR 6,500\./)).toHaveFocus();
    await expect.element(page.getByText('NPR 6,500 saved for STD on 10 Dec 2026.')).toBeInTheDocument();

    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('moves between cells with the arrow keys, cancels with Escape and keeps a bad entry for correction', async () => {
    const a = actions();
    renderWorkspace({ actions: a });

    await cellButton(/^STD, Tue 8 Dec/).click();
    await userEvent.keyboard('{Escape}{ArrowDown}{ArrowRight}');

    await expect.element(cellButton(/^DLX, Wed 9 Dec/)).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    await userEvent.keyboard('abc{Enter}');

    expect(a.setPrices).not.toHaveBeenCalled();

    await expect.element(page.getByRole('textbox', { name: /^DLX, Wed 9 Dec/ })).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByRole('alert')).toHaveTextContent('Not saved: A price above 0, like 5000 or 4250.50.');
  });

  it('shows a derived plan read-only, computed from its parent', async () => {
    renderWorkspace({ actions: actions(), grid: { ...grid, plan: grid.plans[1]! } });

    await expect.element(page.getByText('NREF follows BAR at −10 %, so its prices are computed. Change BAR\'s prices to move them.')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Edit prices' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Edit restrictions' })).toBeInTheDocument();

    expect(document.querySelectorAll('td button')).toHaveLength(0);
  });

  it('raises weekend prices by 15 % in bulk', async () => {
    const a = actions({ setPrices: vi.fn().mockResolvedValue({ ok: true, data: { cells: 4 } }) });
    renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Edit prices' }).click();
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Sun']) {
      await page.getByRole('checkbox', { name: day, exact: true }).click();
    }
    await page.getByLabelText('Adjust current prices').click();
    await userEvent.fill(page.getByLabelText('Adjustment value'), '15');
    await page.getByRole('button', { name: /^Save/ }).click();

    expect(a.setPrices).toHaveBeenCalledWith(expect.objectContaining({
      input: { ratePlanId: BAR, roomTypeIds: [STD, DLX], from: '2026-12-08', to: '2026-12-10', weekdays: [5, 6], change: { mode: 'adjust', by: { kind: 'percent', percent: '15' } } },
    }));

    await expect.element(page.getByRole('status').first()).toHaveTextContent('4 prices adjusted.');
  });

  it('sets a minimum stay for all plans on one room type', async () => {
    const a = actions();
    renderWorkspace({ actions: a });

    await page.getByRole('button', { name: 'Edit restrictions' }).click();
    await page.getByLabelText('Applies to plan').selectOptions('All plans');
    await page.getByLabelText('Room type', { exact: true }).selectOptions('DLX · Deluxe');
    await userEvent.fill(page.getByLabelText('Minimum stay (nights)'), '2');
    await page.getByRole('button', { name: 'Save restrictions' }).click();

    expect(a.setRestrictions).toHaveBeenCalledWith(expect.objectContaining({
      input: { ratePlanId: null, roomTypeId: DLX, from: '2026-12-08', to: '2026-12-10', weekdays: [0, 1, 2, 3, 4, 5, 6], minLos: 2, maxLos: null, cta: false, ctd: false, stopSell: false },
    }));
  });

  it('sends the user to rate plans when there are none', async () => {
    renderWorkspace({ grid: { ...grid, plans: [], plan: null, types: [] }, actions: actions() });

    await expect.element(page.getByText('No rate plans yet')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'plans' })).toBeInTheDocument();
  });

  it('shows a rule\'s adjustment and a lock, edits from the price staff set, and locks in bulk', async () => {
    const a = actions();
    const ruled: RateGridData = {
      ...grid,
      types: [
        { id: STD, code: 'STD', name: 'Standard', nights: {
          [NIGHTS[0]!]: { ...cell('4400.00'), base: '4000.00', ruleBps: 1000 },
          [NIGHTS[1]!]: { ...cell('4000.00'), locked: true },
          [NIGHTS[2]!]: cell(null),
        } },
      ],
    };
    renderWorkspace({ actions: a, grid: ruled });

    await expect.element(page.getByText('+10 %', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('locked', { exact: true })).toBeInTheDocument();
    await expect.element(cellButton(/STD, Tue 8 Dec 2026: NPR 4,400\. \+10 % by pricing rules from NPR 4,000\./)).toBeInTheDocument();
    await expect.element(cellButton(/STD, Wed 9 Dec 2026: NPR 4,000\. Locked/)).toBeInTheDocument();

    await cellButton(/^STD, Tue 8 Dec 2026/).click();

    await expect.element(page.getByRole('textbox').first()).toHaveValue('4000');

    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: 'Edit prices' }).click();
    await page.getByLabelText('Lock', { exact: true }).click();
    await page.getByRole('button', { name: /^Lock 3 prices/ }).click();

    expect(a.lockPrices).toHaveBeenCalledWith(expect.objectContaining({
      input: { ratePlanId: BAR, roomTypeIds: [STD], from: '2026-12-08', to: '2026-12-10', weekdays: [0, 1, 2, 3, 4, 5, 6], locked: true },
    }));
    expect(a.setPrices).not.toHaveBeenCalled();

    await expect.element(page.getByRole('status').first()).toHaveTextContent('1 price locked.');
  });
});
