import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { PropertyForm } from './PropertyForm';
import { NEW_PROPERTY_DEFAULTS } from './propertyFormValues';

function renderForm(props: Partial<Parameters<typeof PropertyForm>[0]> = {}) {
  const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: {} });
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PropertyForm mode="create" initial={NEW_PROPERTY_DEFAULTS} onSubmit={onSubmit} {...props} />
    </NextIntlClientProvider>,
  );
  return onSubmit;
}

describe('PropertyForm', () => {
  it('suggests the web address from the name and submits Nepal defaults', async () => {
    const onSubmit = renderForm();

    await userEvent.fill(page.getByLabelText('Property name'), 'Hotel Yak & Yeti');

    await expect.element(page.getByLabelText('Web address')).toHaveValue('hotel-yak-yeti');

    await page.getByRole('button', { name: 'Create property' }).click();

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Hotel Yak & Yeti',
      slug: 'hotel-yak-yeti',
      currency: 'NPR',
      timezone: 'Asia/Kathmandu',
      fiscalCalendar: 'nepal',
      country: 'NP',
    }));
  });

  it('fills an Indian property\'s currency, time zone, fiscal year and GSTIN rule from the country (Unit 8.1)', async () => {
    const onSubmit = renderForm();

    await userEvent.fill(page.getByLabelText('Property name'), 'Hotel Ganga');
    await userEvent.selectOptions(page.getByLabelText('Country'), 'IN');

    await expect.element(page.getByLabelText('Base currency')).toHaveValue('INR');
    await expect.element(page.getByLabelText('Time zone')).toHaveValue('Asia/Kolkata');
    await expect.element(page.getByLabelText('Fiscal calendar')).toHaveValue('april');

    // A Nepali PAN is no GSTIN
    await userEvent.fill(page.getByLabelText('GSTIN'), '601234567');
    await page.getByRole('button', { name: 'Create property' }).click();

    await expect.element(page.getByText('This isn\'t a valid GSTIN. Check the 15 characters.')).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('GSTIN'), '27aapfu0939f1zv');
    await page.getByRole('button', { name: 'Create property' }).click();

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata', fiscalCalendar: 'april', taxId: '27aapfu0939f1zv' }));
  });

  it('asks for a tax ID in any format for a country with no market pack, keeping the currency to choose', async () => {
    renderForm();

    await userEvent.selectOptions(page.getByLabelText('Country'), 'GB');
    await userEvent.selectOptions(page.getByLabelText('Base currency'), 'GBP');

    await expect.element(page.getByLabelText('Tax ID')).toBeInTheDocument();
    await expect.element(page.getByLabelText('Fiscal calendar')).toHaveValue('gregorian');
    await expect.element(page.getByLabelText('Base currency')).toHaveValue('GBP');
  });

  it('shows "address taken" on the slug field after a conflict', async () => {
    renderForm({ onSubmit: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { slug: ['taken'] } } }) });

    await page.getByRole('button', { name: 'Create property' }).click();

    await expect.element(page.getByText('Another property already uses this address.')).toBeInTheDocument();
    await expect.element(page.getByRole('status')).toHaveTextContent('Some fields need attention.');
  });

  it('keeps slug and currency fixed when editing, and has no save button when read-only', async () => {
    renderForm({ mode: 'edit', readOnly: true, initial: { ...NEW_PROPERTY_DEFAULTS, name: 'Pokhara', slug: 'pokhara' } });

    await expect.element(page.getByLabelText('Web address')).toBeDisabled();
    await expect.element(page.getByLabelText('Base currency')).toBeDisabled();
    await expect.element(page.getByLabelText('Property name')).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Save settings' })).not.toBeInTheDocument();
  });
});
