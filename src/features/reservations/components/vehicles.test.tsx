import type { BookingOffer } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { BookingForm } from './BookingForm';
import { VehiclesPanel } from './VehiclesPanel';

// Vehicle details on a booking and a reservation (Unit 14.1, FR-26.1).

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const offer: BookingOffer = {
  roomType: { id: ID(1), code: 'DLX', name: 'Deluxe' },
  plan: { id: ID(2), code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false },
  nights: 2,
  totalMinor: 21_900_00n,
};

const renderForm = async (lookupVehicles?: ReturnType<typeof vi.fn>) => {
  const props = {
    property,
    offer,
    stay: { arrival: '2026-12-07', departure: '2026-12-09', adults: 2, children: 0 },
    guest: { id: ID(3), name: 'Asha Gurung' },
    currency: 'NPR',
    calendar: 'nepal' as const,
    canOverride: false,
    createReservation: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), confirmationNo: 'POK-100001' } }),
    lookupVehicles: lookupVehicles as never,
    submissionKey: 'key-1',
    onBooked: vi.fn(),
    onStale: vi.fn(),
  };
  await render(wrap(<BookingForm {...props} />));
  return props;
};

describe('vehicle details (Unit 14.1)', () => {
  it('books without vehicles by default, and with the ones added', async () => {
    const props = await renderForm();

    await expect.element(page.getByRole('group', { name: 'Vehicle details' })).toBeVisible();

    await page.getByRole('button', { name: 'Book' }).click();
    await vi.waitFor(() => expect(props.createReservation).toHaveBeenCalledTimes(1));

    expect(props.createReservation.mock.calls[0]![0].input).not.toHaveProperty('vehicles');

    await page.getByRole('button', { name: 'Add vehicle' }).click();

    // The new row takes the focus at its plate
    await expect.element(page.getByRole('textbox', { name: 'Number plate' })).toHaveFocus();

    await page.getByRole('textbox', { name: 'Number plate' }).fill('BA 2 PA 1234');
    await page.getByRole('textbox', { name: 'Note' }).fill('Silver Swift');
    await page.getByRole('button', { name: 'Book' }).click();
    await vi.waitFor(() => expect(props.createReservation).toHaveBeenCalledTimes(2));

    expect(props.createReservation.mock.calls[1]![0].input.vehicles).toEqual([{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }]);
  });

  it('offers a returning guest\'s last vehicles, added only when asked', async () => {
    const lookup = vi.fn().mockResolvedValue([{ plate: 'GA 1 KHA 55', kind: 'jeep_suv', note: null }]);
    const props = await renderForm(lookup);

    await expect.element(page.getByText('GA 1 KHA 55')).toBeVisible();

    expect(lookup).toHaveBeenCalledWith('pokhara', ID(3));
    await expect.element(page.getByRole('textbox', { name: 'Number plate' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Add it' }).click();

    await expect.element(page.getByRole('textbox', { name: 'Number plate' })).toHaveValue('GA 1 KHA 55');
    await expect.element(page.getByRole('combobox', { name: 'Type' })).toHaveValue('jeep_suv');

    await page.getByRole('button', { name: 'Book' }).click();
    await vi.waitFor(() => expect(props.createReservation).toHaveBeenCalled());

    expect(props.createReservation.mock.calls[0]![0].input.vehicles).toEqual([{ plate: 'GA 1 KHA 55', kind: 'jeep_suv', note: null }]);
  });

  it('stops at 5 vehicles', async () => {
    await renderForm();
    const add = page.getByRole('button', { name: /^Add (vehicle|another)$/ });
    for (let i = 0; i < 5; i += 1) {
      await add.click();
    }

    await expect.element(add).toBeDisabled();
    await expect.element(page.getByText('Up to 5 vehicles')).toBeVisible();
  });

  it('lists a stay\'s vehicles and replaces them from the side sheet', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: { reservationId: ID(5), vehicles: 1 } });
    await render(wrap(
      <VehiclesPanel
        reservationId={ID(5)}
        vehicles={[{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }, { plate: 'बा ९३ प ५५', kind: 'motorbike', note: null }]}
        property={property}
        edit={{ save }}
      />,
    ));
    const list = page.getByRole('region', { name: 'Vehicle details' });

    await expect.element(list.getByText('बा ९३ प ५५')).toBeVisible();
    await expect.element(list.getByText('Silver Swift')).toBeVisible();

    await page.getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('button', { name: 'Remove बा ९३ प ५५' }).click();
    await page.getByRole('button', { name: 'Save vehicles' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalled());

    expect(save.mock.calls[0]![0].input).toEqual({ reservationId: ID(5), vehicles: [{ plate: 'BA 2 PA 1234', kind: 'car', note: 'Silver Swift' }] });

    await expect.element(page.getByText('Vehicles saved.')).toBeInTheDocument();
    expect(router.refresh).toHaveBeenCalled();
  });

  it('says when a stay has ended, and hides an empty list that can\'t take vehicles', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { status: ['checked_out'] } } });
    const { rerender } = await render(wrap(<VehiclesPanel reservationId={ID(5)} vehicles={[]} property={property} edit={{ save }} />));

    await expect.element(page.getByText('No vehicle on file.')).toBeVisible();

    await page.getByRole('button', { name: 'Add vehicle' }).first().click();
    await page.getByRole('button', { name: 'Save vehicles' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('This stay has ended, so its vehicles can\'t change.');

    await rerender(wrap(<VehiclesPanel reservationId={ID(5)} vehicles={[]} property={property} edit={null} />));

    await expect.element(page.getByRole('region', { name: 'Vehicle details' })).not.toBeInTheDocument();
  });
});
