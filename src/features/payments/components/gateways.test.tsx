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

describe('GatewaySettings (Units 4.5–4.6)', () => {
  it('saves Khalti with its key, and never shows the key again', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: { provider: 'khalti' } });
    await render(wrap(<GatewaySettings timezone="Asia/Kathmandu" provider="khalti" settings={settings()} property={property} save={save} />));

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
    await render(wrap(<GatewaySettings timezone="Asia/Kathmandu" provider="khalti" settings={settings({ enabled: true, keySavedAt: '2026-12-07T10:00:00Z', encryptionReady: false })} property={property} save={save} />));

    await expect.element(page.getByRole('note')).toHaveTextContent('ENCRYPTION_KEY isn\'t set on the server');
    await expect.element(page.getByText(/A key is saved/)).toBeVisible();

    await page.getByLabelText('Live').click();
    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'khalti', enabled: true, testMode: false, secretKey: null } }));
  });

  it('saves Fonepay\'s four credentials together, asks for all of them, and shows the notification URL', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'Enter all the credentials.', fieldErrors: { password: ['required'], secretKey: ['required'] } } });
    const url = 'https://hotel.test/api/webhooks/fonepay?o=org_1&p=00000000-0000-4000-8000-000000000099';
    await render(wrap(<GatewaySettings timezone="Asia/Kathmandu" provider="fonepay" settings={settings()} property={property} save={save} notifyUrl={url} />));

    await expect.element(page.getByLabelText('Notification URL')).toHaveValue(url);
    await expect.element(page.getByLabelText('API password')).toHaveAttribute('type', 'password');
    await expect.element(page.getByLabelText('Merchant code')).toHaveAttribute('type', 'text');

    await page.getByLabelText('Take payments through Fonepay').click();
    await page.getByLabelText('Merchant code').fill('NBQM');
    await page.getByLabelText('API username').fill('stayflo_api');
    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'fonepay', enabled: true, testMode: true, merchantCode: 'NBQM', username: 'stayflo_api', password: null, secretKey: null } }));
    await expect.element(page.getByLabelText('API password')).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByText('Enter all the Fonepay credentials to switch it on.').first()).toBeVisible();
  });

  it('saves Stripe\'s key and webhook secret, shows the webhook URL, and explains a key of the wrong mode', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { secretKey: ['live_key_in_test'] } } });
    const url = 'https://hotel.test/api/webhooks/stripe?o=org_1&p=00000000-0000-4000-8000-000000000099';
    await render(wrap(<GatewaySettings timezone="America/New_York" provider="stripe" settings={settings()} property={property} save={save} webhookUrl={url} />));

    await expect.element(page.getByLabelText('Webhook URL')).toHaveValue(url);
    await expect.element(page.getByLabelText('Webhook signing secret')).toHaveAttribute('type', 'password');

    await page.getByLabelText('Take payments through Stripe').click();
    await page.getByLabelText('Secret key', { exact: true }).fill('sk_live_51HotelOwnKey000');
    await page.getByLabelText('Webhook signing secret').fill('whsec_lakeside_000000000000');
    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'stripe', enabled: true, testMode: true, secretKey: 'sk_live_51HotelOwnKey000', webhookSecret: 'whsec_lakeside_000000000000' } }));
    await expect.element(page.getByText('That is a live key, but Stripe is set to test mode. Use a test key, or switch the mode.').first()).toBeVisible();
  });

  it('asks Razorpay for its key ID, key secret and webhook secret', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(<GatewaySettings timezone="Asia/Kolkata" provider="razorpay" settings={settings()} property={property} save={save} webhookUrl="https://hotel.test/api/webhooks/razorpay?o=org_1&p=x" />));

    await expect.element(page.getByLabelText('Key ID')).toHaveAttribute('type', 'text');
    await expect.element(page.getByLabelText('Key secret')).toHaveAttribute('type', 'password');

    await page.getByLabelText('Take payments through Razorpay').click();
    await page.getByLabelText('Key ID').fill('rzp_test_GoaKey01');
    await page.getByLabelText('Key secret').fill('goaSecret0123');
    await page.getByLabelText('Webhook signing secret').fill('goa_hook_secret');
    await page.getByRole('button', { name: 'Save' }).click();

    expect(save).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'razorpay', enabled: true, testMode: true, keyId: 'rzp_test_GoaKey01', secretKey: 'goaSecret0123', webhookSecret: 'goa_hook_secret' } }));
  });
});
