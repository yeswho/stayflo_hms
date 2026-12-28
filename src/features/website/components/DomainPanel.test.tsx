import type { DomainView } from '../domain';
import type { DomainCalls } from './DomainPanel';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { DomainPanel } from './DomainPanel';
import '@/styles/global.css';

// Settings → Website → Custom domain (Unit 10.4): add a domain, see the records to set and what the last check
// found, check again, and remove it after confirming.

const h = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh: h.refresh }) }));

const PENDING: DomainView = {
  hostname: 'www.fewahotel.com',
  status: 'pending',
  failureReason: null,
  ownership: { type: 'TXT', name: '_stayflo.www.fewahotel.com', value: 'stayflo-verify=abc123' },
  routing: [{ type: 'CNAME', name: 'www.fewahotel.com', value: 'cname.vercel-dns.com' }],
  ownershipOk: true,
  routingOk: false,
  lastCheckedAt: '2026-12-28T10:00:00.000Z',
  verifiedAt: null,
  checkDeadline: '2026-12-31T10:00:00.000Z',
};

const calls = (): DomainCalls & { add: ReturnType<typeof vi.fn>; check: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> } => ({
  add: vi.fn(async () => ({ ok: true as const, data: PENDING })),
  check: vi.fn(async () => ({ ok: true as const, data: PENDING })),
  remove: vi.fn(async () => ({ ok: true as const, data: { removed: PENDING.hostname } })),
});

const show = (c: DomainCalls, domain: DomainView | null, extra: Partial<Parameters<typeof DomainPanel>[0]> = {}) => render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
    <DomainPanel domain={domain} available subdomain="fewa.stayflo.com" published timezone="Asia/Kathmandu" locale="en" propertySlug="pokhara" propertyId="p1" calls={c} {...extra} />
  </NextIntlClientProvider>,
);

describe('DomainPanel (Unit 10.4)', () => {
  it('adds a domain as typed, and says the subdomain keeps working until it connects', async () => {
    const c = calls();
    await show(c, null);

    await expect.element(page.getByText('Until it\'s connected, the site stays at fewa.stayflo.com.', { exact: false })).toBeVisible();

    await page.getByLabelText('Your domain').fill('www.fewahotel.com');
    await page.getByRole('button', { name: 'Add domain' }).click();

    expect(c.add).toHaveBeenCalledWith({ propertySlug: 'pokhara', propertyId: 'p1', input: { hostname: 'www.fewahotel.com' } });
    expect(h.refresh).toHaveBeenCalled();
  });

  it('shows the server\'s reason under the field', async () => {
    const c = calls();
    c.add.mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: '', fieldErrors: { hostname: ['taken'] } } });
    await show(c, null);

    await page.getByLabelText('Your domain').fill('www.someone.com');
    await page.getByRole('button', { name: 'Add domain' }).click();

    await expect.element(page.getByText('Another hotel\'s site already uses this domain.')).toBeVisible();
    await expect.element(page.getByLabelText('Your domain')).toHaveAttribute('aria-invalid', 'true');
  });

  it('lists the records to set with what the last check found, and checks again', async () => {
    const c = calls();
    await show(c, PENDING);

    await expect.element(page.getByText('Waiting for DNS')).toBeVisible();
    await expect.element(page.getByText('_stayflo.www.fewahotel.com')).toBeVisible();
    await expect.element(page.getByText('stayflo-verify=abc123')).toBeVisible();
    await expect.element(page.getByText('Found', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Not found yet', { exact: true })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Copy: Value' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Check now' }).click();

    expect(c.check).toHaveBeenCalledWith({ propertySlug: 'pokhara', propertyId: 'p1', input: {} });
  });

  it('explains a failure in words', async () => {
    await show(calls(), { ...PENDING, status: 'failed', failureReason: 'dns_not_pointing' });

    await expect.element(page.getByText('Not connected')).toBeVisible();
    await expect.element(page.getByText('The domain doesn\'t point to the site yet.', { exact: false })).toBeVisible();
  });

  it('asks before removing a connected domain, naming where guests will find the site', async () => {
    const c = calls();
    await show(c, { ...PENDING, status: 'active', ownershipOk: true, routingOk: true, verifiedAt: '2026-12-28T11:00:00.000Z' });

    await expect.element(page.getByText('Connected', { exact: true })).toBeVisible();
    // Connected: no records, no "check now"
    await expect.element(page.getByRole('heading', { name: 'DNS records' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Check now' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Remove domain' }).click();

    await expect.element(page.getByText('the site stays at fewa.stayflo.com', { exact: false })).toBeVisible();

    await page.getByRole('button', { name: 'Keep it' }).click();

    expect(c.remove).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Remove domain' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();

    expect(c.remove).toHaveBeenCalledTimes(1);
  });

  it('says so where custom domains aren\'t set up', async () => {
    await show(calls(), null, { available: false });

    await expect.element(page.getByText('Custom domains aren\'t set up on this installation yet.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Add domain' })).not.toBeInTheDocument();
  });
});
