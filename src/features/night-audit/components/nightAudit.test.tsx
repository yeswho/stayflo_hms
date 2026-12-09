import type { NightAuditView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { NightAuditPrechecks } from './NightAuditPrechecks';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const R1 = '00000000-0000-4000-8000-0000000000a1';
const R2 = '00000000-0000-4000-8000-0000000000a2';
const H1 = '00000000-0000-4000-8000-0000000000b1';
const data = (extra: Partial<NightAuditView> = {}): NightAuditView => ({
  businessDate: '2026-12-07',
  dayStatus: 'open',
  outstanding: 3,
  checks: {
    arrival: [
      { id: R1, confirmationNo: 'PKR-1001', guest: 'Asha Gurung', arrival: '2026-12-06', roomType: 'DLX', guarantee: 'none', acknowledged: null },
      { id: R2, confirmationNo: 'PKR-1002', guest: 'Ram Thapa', arrival: '2026-12-07', roomType: 'STD', guarantee: 'none', acknowledged: null },
    ],
    departure: [],
    house_folio: [{ id: H1, payee: 'Staff meals', balanceMinor: '80000', acknowledged: { by: 'Sita Rai', at: '2026-12-07T15:55:00Z', note: null } }],
    payment_intent: [{ id: 'i1', provider: 'khalti', amountMinor: '150000', createdAt: '2026-12-07T10:00:00Z', folioId: 'f1', reservationId: R1, confirmationNo: 'PKR-1001', payee: 'Asha Gurung', acknowledged: null }],
  },
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

describe('NightAuditPrechecks (Unit 4.9)', () => {
  it('lists each check with links to resolve, and who acknowledged what', async () => {
    await render(wrap(<NightAuditPrechecks data={data()} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} />));

    await expect.element(page.getByRole('status')).toHaveTextContent('3 items need resolving or acknowledging before the audit.');
    await expect.element(page.getByRole('heading', { name: /^Arrivals not checked in\s*2$/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'PKR-1001' }).first()).toHaveAttribute('href', `/dashboard/pokhara/reservations/${R1}`);
    await expect.element(page.getByText('Due 6 Dec 2026')).toBeVisible();
    await expect.element(page.getByText('Every guest due out today has left.')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Staff meals' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${H1}`);
    // 15:55 UTC is 21:40 in Kathmandu (+05:45)
    await expect.element(page.getByText('Acknowledged by Sita Rai at 09:40 PM')).toBeVisible();
    await expect.element(page.getByText('Khalti request from 03:45 PM')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Acknowledge Staff meals' })).not.toBeInTheDocument();
  });

  it('acknowledges one item or all of a check', async () => {
    const acknowledge = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { acknowledged: 2 } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { itemIds: ['stale'] } } });
    await render(wrap(<NightAuditPrechecks data={data()} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={acknowledge} />));

    await page.getByRole('button', { name: 'Acknowledge all 2' }).click();

    expect(acknowledge).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { check: 'arrival', itemIds: [R1, R2], note: null } }));
    await expect.element(page.getByText('Acknowledged 2 items.')).toBeVisible();
    expect(refresh).toHaveBeenCalled();

    await page.getByRole('button', { name: 'Acknowledge PKR-1001' }).last().click();

    expect(acknowledge).toHaveBeenLastCalledWith(expect.objectContaining({ input: { check: 'payment_intent', itemIds: ['i1'], note: null } }));
    await expect.element(page.getByRole('alert')).toHaveTextContent('Some of these were resolved meanwhile.');
  });

  it('is read-only once the audit has started, or without the permission', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ dayStatus: 'auditing' })} currency="NPR" calendar="gregorian" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} />));

    await expect.element(page.getByText('Audit in progress')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Acknowledge/ })).not.toBeInTheDocument();
  });

  it('says when everything is clear', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ outstanding: 0, checks: { arrival: [], departure: [], house_folio: [], payment_intent: [] } })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={null} />));

    await expect.element(page.getByRole('status')).toHaveTextContent('All pre-checks are resolved or acknowledged.');
    await expect.element(page.getByText('No gateway payment is waiting.')).toBeVisible();
  });
});
