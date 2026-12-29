import type { RegistrationView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { RegistrationPanel } from './RegistrationPanel';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => router }));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000009' };
const RES = '00000000-0000-4000-8000-000000000004';
const unsigned: RegistrationView = { purposeOfVisit: 'Trekking', arrivedFrom: null, nextDestination: null, signedAt: null, checkedInAt: '2026-12-07T08:00:00Z', checkedOutAt: null, scanCount: 1, scanKeys: [] };
const panel = (registration: RegistrationView, edit: Parameters<typeof RegistrationPanel>[0]['edit']) => (
  <RegistrationPanel reservationId={RES} registration={registration} property={property} timezone="Asia/Kathmandu" openScan={vi.fn()} edit={edit} />
);

describe('completing a registration after check-in', () => {
  it('records the card signed later and the details given since, then refreshes', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, data: {} });
    await render(wrap(panel(unsigned, { save, requestUpload: null })));

    await expect.element(page.getByText('Not signed yet')).toBeVisible();

    await page.getByRole('button', { name: 'Complete registration' }).click();

    await expect.element(page.getByLabelText('Purpose of visit', { exact: false })).toHaveValue('Trekking');

    await page.getByLabelText('Arrived from', { exact: false }).fill('Pokhara airport');
    await page.getByRole('checkbox', { name: 'The guest signed the registration card', exact: false }).click();
    await page.getByRole('button', { name: 'Save registration' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0]).toMatchObject({ propertySlug: 'pokhara', input: { reservationId: RES, purposeOfVisit: 'Trekking', arrivedFrom: 'Pokhara airport', nextDestination: null, cardSigned: true, addIdScanKeys: [] } });

    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalled());

    await expect.element(page.getByText('Registration saved.')).toBeInTheDocument();
  });

  it('shows a recorded signature instead of the tick box, and nothing to change without permission', async () => {
    const save = vi.fn();
    const signed = { ...unsigned, signedAt: '2026-12-07T09:30:00Z' };
    const screen = await render(wrap(panel(signed, { save, requestUpload: null })));

    await page.getByRole('button', { name: 'Edit registration' }).click();

    await expect.element(page.getByRole('dialog').getByText('Signed', { exact: false })).toBeVisible();
    expect(page.getByRole('dialog').getByRole('checkbox').elements()).toHaveLength(0);

    await screen.rerender(wrap(panel(signed, null)));

    await expect.element(page.getByRole('button', { name: 'Edit registration' })).not.toBeInTheDocument();
  });
});
