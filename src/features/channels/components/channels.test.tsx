import type { ChannelConnectionView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ChannelSettings } from './ChannelSettings';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const connection = (extra: Partial<ChannelConnectionView> = {}): ChannelConnectionView => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  provider: 'channex',
  status: 'draft',
  testMode: true,
  partnerPropertyId: '716305c4-561a-4561-a187-7f5b8aeb5920',
  partnerPropertyName: 'Pokhara on Channex',
  lastCheckedAt: '2026-12-07T10:00:00Z',
  lastOkAt: '2026-12-07T10:00:00Z',
  lastError: null,
  createdAt: '2026-12-07T10:00:00Z',
  keySavedAt: '2026-12-07T10:00:00Z',
  ...extra,
});
const actions = () => ({
  connect: vi.fn().mockResolvedValue({ ok: true, data: { id: 'x', status: 'draft' } }),
  test: vi.fn().mockResolvedValue({ ok: true, data: { ok: true, status: 'draft' } }),
  disconnect: vi.fn().mockResolvedValue({ ok: true, data: {} }),
});
const settings = (props: { connections?: ChannelConnectionView[]; allowFake?: boolean; actions: ReturnType<typeof actions> }) => (
  <ChannelSettings connections={props.connections ?? []} property={property} timezone="Asia/Kathmandu" encryptionReady allowFake={props.allowFake ?? false} {...props.actions} />
);

describe('ChannelSettings (Unit 9.1)', () => {
  it('connects Channex in a side sheet with a write-only key, sandbox by default', async () => {
    const a = actions();
    await render(wrap(settings({ actions: a })));

    await expect.element(page.getByText('No channel manager connected')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Connect Fake channel (testing)' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Connect Channex' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabelText('Property ID').fill('716305c4-561a-4561-a187-7f5b8aeb5920');
    await sheet.getByLabelText('API key').fill('channex_api_key_abcdef123456');

    await expect.element(sheet.getByLabelText('API key')).toHaveAttribute('type', 'password');
    await expect.element(sheet.getByLabelText('Sandbox')).toBeChecked();

    await sheet.getByRole('button', { name: 'Save and check' }).click();

    expect(a.connect).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'channex', testMode: true, partnerPropertyId: '716305c4-561a-4561-a187-7f5b8aeb5920', apiKey: 'channex_api_key_abcdef123456' } }));
  });

  it('shows the partner\'s refusal on the field it concerns', async () => {
    const a = actions();
    a.connect.mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { apiKey: ['unauthorized'] } } });
    await render(wrap(settings({ actions: a })));

    await page.getByRole('button', { name: 'Connect Channex' }).click();
    await page.getByLabelText('Property ID').fill('716305c4');
    await page.getByLabelText('API key').fill('channex_api_key_abcdef123456');
    await page.getByRole('button', { name: 'Save and check' }).click();

    await expect.element(page.getByText('The API key was refused.')).toBeVisible();
  });

  it('shows a connection, checks it again and asks before disconnecting', async () => {
    const a = actions();
    a.test.mockResolvedValue({ ok: true, data: { ok: false, reason: 'unavailable', status: 'draft' } });
    await render(wrap(settings({ actions: a, connections: [connection({ lastError: 'unauthorized' })] })));

    await expect.element(page.getByRole('heading', { name: 'Channex' })).toBeVisible();
    await expect.element(page.getByText('Connected · not syncing yet')).toBeVisible();
    await expect.element(page.getByText('Pokhara on Channex')).toBeVisible();
    await expect.element(page.getByText('The API key was refused.')).toBeVisible();

    await page.getByRole('button', { name: 'Check connection' }).click();

    expect(a.test).toHaveBeenCalledWith(expect.objectContaining({ input: { connectionId: '00000000-0000-4000-8000-0000000000c1' } }));
    await expect.element(page.getByText('The check failed: The partner couldn\'t be reached. Try again.')).toBeVisible();

    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();

    await expect.element(page.getByRole('dialog').getByText('Disconnect Channex?')).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();

    expect(a.disconnect).toHaveBeenCalledWith(expect.objectContaining({ input: { connectionId: '00000000-0000-4000-8000-0000000000c1' } }));
  });

  it('offers the fake channel only when allowed, without a key or live mode', async () => {
    const a = actions();
    await render(wrap(settings({ actions: a, allowFake: true })));

    await page.getByRole('button', { name: 'Connect Fake channel (testing)' }).click();
    await page.getByLabelText('Property ID').fill('fake-demo');

    await expect.element(page.getByLabelText('API key')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Save and check' }).click();

    expect(a.connect).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: null } }));
  });
});
