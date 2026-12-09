import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { GatewaySettings } from './GatewaySettings';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const settings = (extra = {}) => ({ enabled: false, testMode: true, keySavedAt: null, encryptionReady: true, ...extra });
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

describe('GatewaySettings (Unit 4.5)', () => {
  it('saves Khalti with its key, and never shows the key again', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: { provider: 'khalti' } });
    await render(wrap(<GatewaySettings khalti={settings()} property={property} save={save} />));

    await expect.element(page.getByText('From the Khalti merchant dashboard: Keys → Secret key.')).toBeVisible();

    await page.getByLabelText('Take payments through Khalti').click();

    await expect.element(page.getByLabelText('Test (sandbox)')).toBeChecked();

    await page.getByLabelText('Secret key', { exact: true }).fill('test_secret_key_0123456789abcdef');

    await expect.element(page.getByLabelText('Secret key', { exact: true })).toHaveAttribute('type', 'password');

    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'khalti', enabled: true, testMode: true, secretKey: 'test_secret_key_0123456789abcdef' } }));
    await expect.element(page.getByText('Saved.')).toBeVisible();
    await expect.element(page.getByLabelText('Secret key', { exact: true })).toHaveValue('');
  });

  it('keeps a saved key when the field is left blank, and says when the server can\'t encrypt', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<GatewaySettings khalti={settings({ enabled: true, keySavedAt: '2026-12-07T10:00:00Z', encryptionReady: false })} property={property} save={save} />));

    await expect.element(page.getByRole('note')).toHaveTextContent('ENCRYPTION_KEY isn\'t set on the server');
    await expect.element(page.getByText(/A key is saved/)).toBeVisible();

    await page.getByLabelText('Live').click();
    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'khalti', enabled: true, testMode: false, secretKey: null } }));
  });
});
