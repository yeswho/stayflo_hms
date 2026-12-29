import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { BaseRateStep } from './BaseRateStep';
import { SetupSteps } from './SetupSteps';
import { TaxesStep } from './TaxesStep';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: React.ComponentProps<'a'>) => <a {...props} />,
}));

const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);
const property = { propertySlug: 'janakpur-inn', propertyId: '7a3b0a52-5c7c-4c86-9d64-0d1e0d6d1f10' };
const types = [
  { id: '0b9f4d7e-1f5c-4a51-9e0b-3c1d2a4b5c6d', code: 'DLX', name: 'Deluxe Double' },
  { id: '1c8e3d6f-2e4b-4b62-8f1a-4d2e3b5c6d7e', code: 'SGL', name: 'Single' },
];

describe('setup wizard (Unit 7.2)', () => {
  it('numbers the steps, marks the done ones, and links only those that can be opened', async () => {
    await wrap(
      <SetupSteps
        states={{ property: 'done', room_types: 'done', rooms: 'current', base_rate: 'locked', taxes: 'locked' }}
        shown="rooms"
        href={step => `/dashboard/setup?property=janakpur-inn&step=${step}`}
      />,
    );

    await expect.element(page.getByRole('link', { name: /Room types/ })).toHaveAttribute('href', '/dashboard/setup?property=janakpur-inn&step=room_types');
    await expect.element(page.getByRole('link', { name: /Rooms/ })).toHaveAttribute('aria-current', 'step');
    await expect.element(page.getByText('Base rate')).toBeVisible();
    expect(page.getByRole('link', { name: /Base rate/ }).elements()).toHaveLength(0);
    // The property step is never reopened here: its settings page edits it
    expect(page.getByRole('link', { name: /Property details/ }).elements()).toHaveLength(0);
  });

  it('sends one price per room type, and asks for a price where one is missing', async () => {
    const setBaseRate = vi.fn(async () => ({ ok: true as const, data: {} }));
    await wrap(<BaseRateStep property={property} types={types} currency="NPR" current={null} range={{ from: '15 Dec 2026', to: '15 Dec 2027' }} setBaseRate={setBaseRate} next="/dashboard/setup?property=janakpur-inn&step=taxes" />);

    await expect.element(page.getByText(/Creates the BAR rate plan/)).toBeVisible();

    await userEvent.fill(page.getByLabelText('DLX · Deluxe Double'), '4500');
    await userEvent.click(page.getByRole('button', { name: 'Save prices and continue' }));

    await expect.element(page.getByText('Enter a price above 0, such as 4500.')).toBeVisible();
    expect(setBaseRate).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('SGL · Single'), '2800.50');
    await userEvent.click(page.getByRole('checkbox', { name: /Prices include taxes/ }));
    await userEvent.click(page.getByRole('button', { name: 'Save prices and continue' }));

    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith('/dashboard/setup?property=janakpur-inn&step=taxes'));

    // Saved: the button stops saying "saving" while the next step loads, and a link opens it if the load stalls
    await expect.element(page.getByRole('status')).toHaveTextContent(/Saved\. Opening the next step/);
    await expect.element(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/dashboard/setup?property=janakpur-inn&step=taxes');
    await expect.element(page.getByRole('button', { name: 'Save prices and continue' })).toBeDisabled();
    expect(router.refresh).not.toHaveBeenCalled();

    expect(setBaseRate).toHaveBeenCalledWith({
      ...property,
      input: { taxInclusive: false, prices: [{ roomTypeId: types[0]!.id, amount: '4500' }, { roomTypeId: types[1]!.id, amount: '2800.50' }] },
    });
  });

  it('lists the taxes in the order they apply, and confirming finishes the setup', async () => {
    const completeSetup = vi.fn(async () => ({ ok: true as const, data: {} }));
    await wrap(
      <TaxesStep
        property={property}
        taxes={[{ code: 'SC', name: 'Service charge', rate: '10%', inclusive: true, order: 1 }, { code: 'VAT', name: 'VAT', rate: '13%', inclusive: true, order: 2 }]}
        accountingHref="/dashboard/janakpur-inn/settings/accounting"
        completeSetup={completeSetup}
        next="/dashboard/setup?property=janakpur-inn"
      />,
    );

    const rows = page.getByRole('row').elements().map(row => row.textContent);

    expect(rows[1]).toMatch(/1SCService charge.*10%/);
    expect(rows[2]).toMatch(/2VATVAT.*13%/);
    await expect.element(page.getByRole('link', { name: 'accounting settings' })).toHaveAttribute('href', '/dashboard/janakpur-inn/settings/accounting');

    await userEvent.click(page.getByRole('button', { name: 'Taxes are right, finish setup' }));

    await vi.waitFor(() => expect(completeSetup).toHaveBeenCalledWith({ ...property, input: {} }));

    await expect.element(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/dashboard/setup?property=janakpur-inn');
    expect(router.push).toHaveBeenCalledWith('/dashboard/setup?property=janakpur-inn');
  });

  it('shows the review read-only once confirmed', async () => {
    await wrap(<TaxesStep property={property} taxes={[]} accountingHref="/x" completeSetup={null} next="/y" />);

    await expect.element(page.getByText('No taxes are set up for this property.')).toBeVisible();
    expect(page.getByRole('button').elements()).toHaveLength(0);
  });
});
