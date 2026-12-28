import type { CbmsOverview } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { CbmsSettings } from './CbmsSettings';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const I1 = '00000000-0000-4000-8000-0000000000b1';
const I2 = '00000000-0000-4000-8000-0000000000b2';
const overview = (extra: Partial<CbmsOverview> = {}): CbmsOverview => ({
  loginSavedAt: '2026-12-01T04:00:00Z',
  sellerPan: '601234567',
  encryptionReady: true,
  counts: { synced: 312, pending: 1, failed: 1 },
  unsynced: [
    { invoiceId: I1, series: 'invoice', number: '2083/84-000313', issuedBusinessDate: '2026-12-06', buyerName: 'Asha Gurung', totalMinor: '621500', status: 'failed', reason: 'credentials', lastCode: '100', attempts: 1, lastAttemptAt: '2026-12-06T09:00:00Z' },
    { invoiceId: I2, series: 'credit_note', number: 'CN-2083/84-000002', issuedBusinessDate: '2026-12-07', buyerName: 'Everest Treks', totalMinor: '-621500', status: 'pending', reason: 'waiting_for_invoice', lastCode: null, attempts: 1, lastAttemptAt: null },
  ],
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ui = (extra: Partial<React.ComponentProps<typeof CbmsSettings>> = {}) => (
  <CbmsSettings overview={overview()} property={property} timezone="Asia/Kathmandu" currency="NPR" retry={vi.fn()} saveLogin={vi.fn()} {...extra} />
);

describe('CbmsSettings (Unit 11.1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    refresh.mockReset();
  });

  it('lists the documents not in CBMS with why, and sends one again', async () => {
    const retry = vi.fn(async () => ({ ok: true as const, data: { resent: 1 } }));
    await render(wrap(ui({ retry })));

    await expect.element(page.getByText('PAN 601234567', { exact: false })).toBeVisible();
    await expect.element(page.getByText('312', { exact: true })).toBeVisible();

    const failed = page.getByRole('row').filter({ hasText: '2083/84-000313' });

    await expect.element(failed).toHaveTextContent('Needs attention');
    await expect.element(failed).toHaveTextContent('IRD didn’t accept the CBMS login');
    await expect.element(failed).toHaveTextContent('IRD code 100.');
    await expect.element(page.getByRole('row').filter({ hasText: 'CN-2083/84-000002' })).toHaveTextContent('Waiting for its invoice to reach CBMS first.');

    await page.getByRole('button', { name: 'Send 2083/84-000313 to CBMS again' }).click();

    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { invoiceId: I1 } }));

    await expect.element(page.getByText('Sending 1 document again.')).toBeVisible();

    expect(refresh).toHaveBeenCalled();

    await page.getByRole('button', { name: 'Send all again' }).click();

    expect(retry).toHaveBeenLastCalledWith(expect.objectContaining({ input: { invoiceId: null } }));
  });

  it('saves the login, never showing the saved one', async () => {
    const saveLogin = vi.fn(async () => ({ ok: true as const, data: { resent: 2 } }));
    await render(wrap(ui({ saveLogin })));

    const password = page.getByLabelText('Password');

    await expect.element(password).toHaveValue('');
    await expect.element(page.getByText('The password is never shown again.', { exact: false })).toBeVisible();

    await page.getByRole('button', { name: 'Save login' }).click();

    await expect.element(page.getByText('Enter the username and password.').first()).toBeVisible();

    expect(saveLogin).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('Username'), 'hotel_pokhara');
    await userEvent.fill(password, 's3cret!');
    await page.getByRole('button', { name: 'Save login' }).click();

    expect(saveLogin).toHaveBeenCalledWith(expect.objectContaining({ input: { username: 'hotel_pokhara', password: 's3cret!' } }));

    await expect.element(page.getByText('Login saved. Sending 2 documents again.')).toBeVisible();
    await expect.element(password).toHaveValue('');
  });

  it('says what is missing, and hides the buttons from staff who can\'t send', async () => {
    await render(wrap(ui({ retry: null, overview: overview({ sellerPan: null, loginSavedAt: null, encryptionReady: false, unsynced: [] }) })));

    await expect.element(page.getByRole('note').filter({ hasText: 'Nothing can be sent until the property has a PAN' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'property settings' })).toHaveAttribute('href', '/dashboard/pokhara/settings');
    await expect.element(page.getByRole('note').filter({ hasText: 'ENCRYPTION_KEY' })).toBeVisible();
    await expect.element(page.getByText('Every document issued since CBMS sync started is in CBMS.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Send all again' })).not.toBeInTheDocument();
  });
});
