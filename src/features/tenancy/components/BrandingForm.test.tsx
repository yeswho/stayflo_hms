import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { BrandingForm } from './BrandingForm';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

const empty = { logoKey: null, logoUrl: null, primaryColor: null, invoiceFooter: null, storage: true };

function setup(branding = empty) {
  const calls = {
    requestUpload: vi.fn(async () => ({ key: 'org/o/org_logo/k.png', url: 'https://bucket.example/k?signed' })),
    save: vi.fn(async () => ({ ok: true as const, data: {} })),
  };
  render(<NextIntlClientProvider locale="en" messages={messages}><BrandingForm orgName="Himalaya Hotels" branding={branding} calls={calls} /></NextIntlClientProvider>);
  return calls;
}

describe('branding settings (Unit 7.4)', () => {
  it('refuses a colour too light for paper, then saves colour and footer', async () => {
    const calls = setup();

    await userEvent.fill(page.getByLabelText('Brand colour'), '#fde047');

    await expect.element(page.getByText(/Too light to read on white paper/)).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Save branding' })).toBeDisabled();

    await userEvent.fill(page.getByLabelText('Brand colour'), '#1d4ed8');
    await userEvent.fill(page.getByLabelText('Invoice footer'), 'Bank: NIC Asia 0123');

    // The preview shows the footer as it will print
    await expect.element(page.getByRole('region', { name: 'Preview' }).getByText('Bank: NIC Asia 0123')).toBeVisible();

    await page.getByRole('button', { name: 'Save branding' }).click();

    await expect.element(page.getByText('Branding saved. New prints and PDFs use it.')).toBeVisible();
    expect(calls.save).toHaveBeenCalledWith({ input: { logoKey: null, primaryColor: '#1d4ed8', invoiceFooter: 'Bank: NIC Asia 0123' } });
    expect(refresh).toHaveBeenCalled();
  });

  it('uploads a logo straight to storage and saves its key', async () => {
    const put = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    const calls = setup();

    await userEvent.upload(page.getByLabelText('Logo'), new File([new Uint8Array([0x89, 0x50, 0x4E, 0x47])], 'logo.png', { type: 'image/png' }));

    await expect.element(page.getByRole('button', { name: 'Replace logo' })).toBeVisible();
    expect(calls.requestUpload).toHaveBeenCalledWith({ contentType: 'image/png', bytes: 4 });
    expect(put).toHaveBeenCalledWith('https://bucket.example/k?signed', expect.objectContaining({ method: 'PUT' }));

    await page.getByRole('button', { name: 'Save branding' }).click();

    expect(calls.save).toHaveBeenCalledWith({ input: { logoKey: 'org/o/org_logo/k.png', primaryColor: null, invoiceFooter: null } });

    put.mockRestore();
  });

  it('explains when there is no storage for a logo', async () => {
    setup({ ...empty, storage: false });

    await expect.element(page.getByText(/File storage isn't set up yet/)).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Upload logo' })).toBeDisabled();
  });
});
