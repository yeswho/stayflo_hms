import type { PartnerAccess as Access, PortalOffer, PortalOverview } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { PartnerAccess } from './PartnerAccess';
import { PortalWorkspace } from './PortalWorkspace';
import '@/styles/global.css';

// The partner portal's screens (Unit 12.2): the account page's access section, and the portal itself.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  usePathname: () => '/portal/m1',
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ok = (data: unknown) => vi.fn().mockResolvedValue({ ok: true, data });
const property = { propertySlug: 'pokhara', propertyId: ID(99) };

const access: Access = {
  users: [
    { id: ID(1), name: 'Pasang', email: 'pasang@trek.example', status: 'active', claimedAt: '2026-12-01T05:00:00.000Z', createdAt: '2026-11-30T05:00:00.000Z' },
    { id: ID(2), name: 'Mingma', email: 'mingma@trek.example', status: 'invited', claimedAt: null, createdAt: '2026-12-02T05:00:00.000Z' },
  ],
  plans: [
    { id: ID(10), code: 'BAR', name: 'Best available', isPrivate: false, linked: false },
    { id: ID(11), code: 'AGT', name: 'Agency net', isPrivate: true, linked: true },
  ],
};

describe('partner access on the account page', () => {
  it('invites someone, ends someone\'s access and saves the rates the account books', async () => {
    const actions = { invite: ok({ id: ID(3) }), revoke: ok({ id: ID(1) }), setPlans: ok({ count: 2 }) };
    await render(wrap(<PartnerAccess accountId={ID(50)} accountName="Trek Nepal" access={access} property={property} timezone="Asia/Kathmandu" actions={actions} />));

    await expect.element(page.getByText('pasang@trek.example').first()).toBeVisible();
    await expect.element(page.getByText('Negotiated', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'End Pasang\'s access' }).click();

    expect(actions.revoke).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Confirm: end Pasang\'s access' }).click();

    expect(actions.revoke).toHaveBeenCalledWith(expect.objectContaining({ input: { memberId: ID(1) } }));

    await page.getByRole('checkbox', { name: /BAR/ }).click();
    await page.getByRole('button', { name: 'Save rates' }).click();

    expect(actions.setPlans).toHaveBeenCalledWith(expect.objectContaining({ input: { companyAccountId: ID(50), ratePlanIds: expect.toSatisfy((ids: string[]) => [...ids].sort().join() === [ID(10), ID(11)].join()) } }));

    await page.getByRole('button', { name: 'Invite someone' }).click();
    await page.getByLabelText(/^Name/).fill('Dawa');
    await page.getByLabelText(/^Email/).fill('dawa@trek.example');
    await page.getByRole('button', { name: 'Send invitation' }).click();

    expect(actions.invite).toHaveBeenCalledWith(expect.objectContaining({ input: { companyAccountId: ID(50), email: 'dawa@trek.example', name: 'Dawa' } }));
    await expect.element(page.getByText('Invitation sent to Dawa.')).toBeVisible();
  });

  it('is read-only without the right to manage the account', async () => {
    await render(wrap(<PartnerAccess accountId={ID(50)} accountName="Trek Nepal" access={access} property={property} timezone="Asia/Kathmandu" actions={{ invite: null, revoke: null, setPlans: null }} />));

    await expect.element(page.getByText('mingma@trek.example').first()).toBeVisible();

    expect(page.getByRole('button', { name: 'Invite someone' }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: 'Save rates' }).elements()).toHaveLength(0);
  });
});

const overview: PortalOverview = {
  hotel: 'Hotel Pokhara',
  account: { name: 'Trek Nepal', kind: 'agency', commissionBps: 1000, paymentTermsDays: 30, creditLimitMinor: '5000000', availableMinor: '4005600' },
  currency: 'NPR',
  businessDate: '2026-12-07',
  timezone: 'Asia/Kathmandu',
  bookings: [
    { id: ID(20), confirmationNo: 'POK-100004', guestName: 'Lena Fischer', roomType: 'Deluxe', plan: 'Agency net', arrival: '2026-12-10', departure: '2026-12-12', adults: 2, children: 0, status: 'confirmed', totalMinor: '994400', version: 1, specialRequests: 'Ref V-1042' },
  ],
  items: [
    { id: ID(30), date: '2026-12-01', dueDate: '2026-12-31', description: 'Anna Berg · 2083/84-000012', amountMinor: '1107400', openMinor: '1107400', creditMinor: '80000', netMinor: '1027400' },
  ],
  totals: { openMinor: '1107400', creditMinor: '80000', netMinor: '1027400' },
};
const offers: PortalOffer[] = [{ roomTypeId: ID(40), roomType: 'Deluxe', maxOccupancy: 2, remaining: 3, plans: [{ id: ID(11), code: 'AGT', name: 'Agency net', mealPlan: 'CP', totalMinor: '994400', problems: [] }] }];
const search = { arrival: '2026-12-10', departure: '2026-12-12', adults: 2, children: 0 };

describe('the partner portal', () => {
  it('books one of the account\'s rates for a guest, confirmed at once', async () => {
    const actions = { book: ok({ reservationId: ID(21), confirmationNo: 'POK-100005' }), cancel: ok({}) };
    await render(wrap(<PortalWorkspace memberId={ID(5)} overview={overview} search={search} searchInvalid={false} results={{ ok: true, nights: 2, currency: 'NPR', offers }} actions={actions} />));

    await expect.element(page.getByText(/10 % commission/)).toBeVisible();

    await page.getByRole('button', { name: 'Book Deluxe at Agency net' }).click();
    await page.getByLabelText(/^Guest's first name/).fill('Jonas');
    await page.getByLabelText(/^Guest's last name/).fill('Weber');
    await page.getByLabelText(/^Your reference/).fill('V-2001');
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    expect(actions.book).toHaveBeenCalledWith(expect.objectContaining({
      memberId: ID(5),
      input: expect.objectContaining({ arrival: '2026-12-10', departure: '2026-12-12', adults: 2, children: 0, roomTypeId: ID(40), ratePlanId: ID(11), firstName: 'Jonas', lastName: 'Weber', reference: 'V-2001' }),
    }));
    await expect.element(page.getByText(/Booked: POK-100005/)).toBeVisible();
  });

  it('says what credit is left when a booking is over the limit', async () => {
    const actions = { book: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { companyAccountId: ['over_credit_limit', '5056.00'] } } }), cancel: ok({}) };
    await render(wrap(<PortalWorkspace memberId={ID(5)} overview={overview} search={search} searchInvalid={false} results={{ ok: true, nights: 2, currency: 'NPR', offers }} actions={actions} />));

    await page.getByRole('button', { name: 'Book Deluxe at Agency net' }).click();
    await page.getByLabelText(/^Guest's first name/).fill('Jonas');
    await page.getByLabelText(/^Guest's last name/).fill('Weber');
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    await expect.element(page.getByText(/over your credit limit with the hotel: .*5,056\.00 is available/)).toBeVisible();
  });

  it('cancels a booking only after a second press, and shows the commission credited on what is owed', async () => {
    const actions = { book: ok({}), cancel: ok({}) };
    // Wide enough for the commission column, which a phone folds away
    await page.viewport(1280, 900);
    await render(wrap(<PortalWorkspace memberId={ID(5)} overview={overview} search={search} searchInvalid={false} results={{ ok: true, nights: 2, currency: 'NPR', offers: [] }} actions={actions} />));

    await expect.element(page.getByText(/hasn't given your account any rates/)).toBeVisible();

    await page.getByRole('button', { name: 'Cancel booking POK-100004' }).click();

    expect(actions.cancel).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Cancel booking', exact: true }).click();

    expect(actions.cancel).toHaveBeenCalledWith(expect.objectContaining({ memberId: ID(5), input: { reservationId: ID(20), version: 1 } }));
    await expect.element(page.getByText('Cancelled POK-100004.')).toBeVisible();

    const statement = page.getByRole('table', { name: 'What you owe the hotel' });

    await expect.element(statement.getByText(/−.*800\.00/).first()).toBeVisible();
    await expect.element(statement.getByText(/10,274\.00/).first()).toBeVisible();
  });
});
