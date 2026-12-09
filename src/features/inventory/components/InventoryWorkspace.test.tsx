import type { InventoryGridData } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { InventoryWorkspace } from './InventoryWorkspace';

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const DLX = '00000000-0000-4000-8000-0000000000d1';
const STE = '00000000-0000-4000-8000-0000000000e1';
const night = (physical: number, sold = 0, allowance = 0) => ({ physical, outOfOrder: 0, sold, allowance });

// Business date Tue 8 Dec 2026; three nights shown to keep the fixture small
const grid: InventoryGridData = {
  from: '2026-12-08',
  nights: ['2026-12-08', '2026-12-09', '2026-12-10'],
  horizonEnd: '2028-12-06',
  types: [
    { id: DLX, code: 'DLX', name: 'Deluxe Double', nights: { '2026-12-08': night(6, 1), '2026-12-09': night(6, 6, 2), '2026-12-10': night(6, 6) } },
    { id: STE, code: 'STE', name: 'Suite', nights: { '2026-12-08': night(1) } },
  ],
};

function renderWorkspace(props: Partial<Parameters<typeof InventoryWorkspace>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <InventoryWorkspace property={property} grid={grid} businessDate="2026-12-08" calendar="nepal" navigation={<p>nav</p>} onChanged={onChanged} {...props} />
    </NextIntlClientProvider>,
  );
  return onChanged;
}

const cellText = (type: string, column: number) =>
  (document.querySelectorAll(`tbody tr`)[type === 'DLX' ? 0 : 1]!.querySelectorAll('td')[column]!.querySelector('[aria-hidden]')!.textContent);

describe('InventoryWorkspace', () => {
  it('shows rooms left per night, the overbooking allowance, sold-out nights and missing nights, read-only without the action', async () => {
    renderWorkspace();

    await expect.element(page.getByRole('rowheader', { name: /DLX/ })).toBeInTheDocument();

    expect(cellText('DLX', 0)).toBe('5');
    expect(cellText('DLX', 1)).toBe('0+2');
    expect(cellText('DLX', 2)).toBe('0');
    expect(cellText('STE', 1)).toBe('–');

    await expect.element(page.getByText('5 left of 6 rooms; 1 sold, 0 out of order, overbooking +0')).toBeInTheDocument();
    // Overbooking still allows 2 more on the 9th; the 10th is sold out
    await expect.element(page.getByText(/^Sold out\. 0 left of 6 rooms/)).toBeInTheDocument();

    expect(document.querySelectorAll('td.text-destructive')).toHaveLength(1);

    await expect.element(page.getByText('Business date')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Set overbooking' })).not.toBeInTheDocument();
  });

  it('sets overbooking for a range of nights and reports it', async () => {
    const setOverbookAllowance = vi.fn().mockResolvedValue({ ok: true, data: { roomTypeId: DLX, nights: 3 } });
    const onChanged = renderWorkspace({ setOverbookAllowance });

    await page.getByRole('button', { name: 'Set overbooking' }).click();
    await userEvent.fill(page.getByLabelText('Last night'), '2026-12-10');
    await userEvent.fill(page.getByLabelText('Extra bookings allowed'), '2');

    await expect.element(page.getByText('3 nights', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByText('24 Mangsir 2083')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Save for 3 nights' }).click();

    expect(setOverbookAllowance).toHaveBeenCalledWith({ ...property, input: { roomTypeId: DLX, from: '2026-12-08', to: '2026-12-10', allowance: 2 } });

    await expect.element(page.getByRole('status')).toHaveTextContent('Overbooking saved for 3 nights.');

    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('checks the allowance before calling the server', async () => {
    const setOverbookAllowance = vi.fn();
    renderWorkspace({ setOverbookAllowance });

    await page.getByRole('button', { name: 'Set overbooking' }).click();
    await userEvent.fill(page.getByLabelText('Extra bookings allowed'), '100');
    await page.getByRole('button', { name: 'Save for 1 night' }).click();

    await expect.element(page.getByText('A whole number from 0 to 99.')).toBeInTheDocument();
    await expect.element(page.getByLabelText('Extra bookings allowed')).toHaveAttribute('aria-invalid', 'true');

    expect(setOverbookAllowance).not.toHaveBeenCalled();
  });

  it('names the nights that are already sold beyond the new allowance, in the user\'s language', async () => {
    const setOverbookAllowance = vi.fn().mockResolvedValue({
      ok: false,
      error: { code: 'CONFLICT', message: 'server text', fieldErrors: { allowance: ['below_sold'], nights: ['2026-12-09'] } },
    });
    renderWorkspace({ setOverbookAllowance });

    await page.getByRole('button', { name: 'Set overbooking' }).click();
    await userEvent.fill(page.getByLabelText('Extra bookings allowed'), '0');
    await page.getByRole('button', { name: 'Save for 1 night' }).click();

    await expect.element(page.getByText('More rooms are already sold than this allows on 9 Dec 2026.')).toBeInTheDocument();
    await expect.element(page.getByText('server text')).not.toBeInTheDocument();
  });

  it('teaches the first step when the property has no room types', async () => {
    renderWorkspace({ grid: { ...grid, types: [] }, setOverbookAllowance: vi.fn() });

    await expect.element(page.getByText('No room types yet')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Set overbooking' })).not.toBeInTheDocument();
  });
});
