import type { CatalogEntry } from '../actionCatalog';
import type { AuditRow, OrgDetail as Detail } from '../tenantModel';
import type { OrgActionCalls } from './OrgActions';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ActionCatalog } from './ActionCatalog';
import { AuditTable } from './AuditTable';
import { OrgDetail } from './OrgDetail';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);

const entry = (extra: Partial<AuditRow> = {}): AuditRow => ({
  id: 'a1',
  at: '2026-12-12T09:30:00.000Z',
  orgId: 'org_himalaya',
  orgName: 'Himalaya Hotels',
  propertyName: 'Kathmandu',
  actorUserId: 'user_bikash',
  actorName: 'Bikash Rai',
  actorType: 'user',
  impersonatorUserId: null,
  action: 'guest.update',
  outcome: 'succeeded',
  entityType: 'guest',
  entityId: 'g-1',
  reason: null,
  before: { phone: '9800000000' },
  after: { phone: '9811111111' },
  ...extra,
});

const org = (extra: Partial<Detail> = {}): Detail => ({
  id: 'org_himalaya',
  name: 'Himalaya Hotels',
  slug: 'himalaya',
  status: 'active',
  createdAt: '2026-01-01T00:00:00.000Z',
  suspension: null,
  properties: [{ id: 'p1', name: 'Kathmandu', slug: 'ktm', timezone: 'Asia/Kathmandu', active: true, businessDate: '2026-12-10', today: '2026-12-13', rooms: 24, inHouse: 9 }],
  members: [
    { userId: 'user_asha', name: 'Asha Gurung', email: 'asha@example.test', clerkRole: 'org:admin', status: 'active', roles: [] },
    { userId: 'user_bikash', name: 'Bikash Rai', email: null, clerkRole: 'org:member', status: 'active', roles: [{ propertyName: 'Kathmandu', role: 'front_desk' }] },
  ],
  audit: [entry()],
  ...extra,
});

function calls(): OrgActionCalls {
  return {
    suspend: vi.fn(async () => ({ ok: true as const, data: { id: 'org_himalaya', status: 'suspended' } })),
    reactivate: vi.fn(async () => ({ ok: true as const, data: { id: 'org_himalaya', status: 'active' } })),
    resync: vi.fn(async () => ({ ok: true as const, data: { added: 1, updated: 0, removed: 2, unchanged: 3 } })),
  };
}

describe('platform admin: organizations and audit', () => {
  afterEach(() => {
    refresh.mockReset();
  });

  it('shows a group\'s properties with business-date drift, members with their roles, and recent activity', async () => {
    await wrap(<OrgDetail org={org()} actions={null} />);

    await expect.element(page.getByRole('heading', { name: 'Himalaya Hotels' })).toBeVisible();
    await expect.element(page.getByText('3 days behind')).toBeVisible();
    await expect.element(page.getByText('Kathmandu: Front desk')).toBeVisible();
    await expect.element(page.getByText('Every property (admin)')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Full audit log' })).toHaveAttribute('href', '/admin/audit?org=org_himalaya');
    // Support (no manage permission) sees no actions
    expect(page.getByRole('button', { name: 'Suspend' }).query()).toBeNull();
  });

  it('asks for a reason before suspending, then refreshes', async () => {
    const actions = calls();
    await wrap(<OrgDetail org={org()} actions={actions} />);

    await page.getByRole('button', { name: 'Suspend' }).click();
    await page.getByRole('button', { name: 'Suspend group' }).click();

    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();
    expect(actions.suspend).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('Reason'), 'Unpaid invoices');
    await page.getByRole('button', { name: 'Suspend group' }).click();

    await expect.element(page.getByText('Himalaya Hotels is suspended.')).toBeInTheDocument();
    expect(actions.suspend).toHaveBeenCalledWith({ input: { id: 'org_himalaya', reason: 'Unpaid invoices' } });
    expect(refresh).toHaveBeenCalled();
  });

  it('shows the suspension and offers reactivation and re-sync', async () => {
    const actions = calls();
    await wrap(<OrgDetail org={org({ status: 'suspended', suspension: { at: '2026-12-12T08:00:00.000Z', reason: 'Unpaid invoices', by: 'user_staff' } })} actions={actions} />);

    await expect.element(page.getByText('Unpaid invoices · by user_staff')).toBeVisible();

    await page.getByRole('button', { name: 'Re-sync from Clerk' }).click();

    await expect.element(page.getByText('Members re-synced: 1 added, 0 updated, 2 removed.')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Reactivate' }).click();

    await expect.element(page.getByText('Himalaya Hotels is active again.')).toBeInTheDocument();
  });

  it('opens an entry\'s before and after in a side sheet', async () => {
    await wrap(<AuditTable rows={[entry(), entry({ id: 'a2', action: 'folio.post', outcome: 'denied', actorUserId: null, actorType: 'system', before: null, after: null })]} showOrg empty="none" />);

    await expect.element(page.getByText('Denied')).toBeVisible();
    await expect.element(page.getByText('System').first()).toBeVisible();

    await page.getByRole('button', { name: 'Details of guest.update' }).click();

    await expect.element(page.getByRole('dialog')).toBeVisible();
    await expect.element(page.getByText(/"phone": "9811111111"/)).toBeVisible();
  });

  it('lists server actions, filters them and opens one\'s input and who may run it', async () => {
    const checkIn: CatalogEntry = { id: 'frontdesk.check_in', name: 'frontdesk.check_in', kind: 'staff', feature: 'frontdesk', scope: 'property', permission: 'frontdesk.checkin', idempotent: true, exportName: 'checkIn', file: 'src/features/frontdesk/actions.ts', line: 13, input: [{ name: 'reservationId', type: 'string', optional: false }, { name: 'nextDestination', type: 'string | null', optional: true }], roles: ['front_desk'] };
    const suspend: CatalogEntry = { id: 'tenant.suspend', name: 'tenant.suspend', kind: 'platform', feature: 'platform', scope: 'platform', permission: 'platform.tenant.manage', idempotent: false, exportName: 'suspendOrganization', file: 'src/features/platform/tenantActions.ts', line: 11, input: [], roles: ['superadmin'] };
    await wrap(<ActionCatalog entries={[checkIn, suspend]} />);

    await expect.element(page.getByRole('heading', { name: '2 server actions' })).toBeVisible();
    await expect.element(page.getByText('Checks an arriving guest in to a room, with the registration details and ID scans.')).toBeVisible();

    // Matches words in the description too
    await userEvent.fill(page.getByRole('searchbox'), 'suspends');

    expect(page.getByText('frontdesk.check_in').query()).toBeNull();

    await userEvent.fill(page.getByRole('searchbox'), '');

    await page.getByRole('button', { name: 'Details of frontdesk.check_in' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('Org admins, Front desk')).toBeVisible();
    await expect.element(sheet.getByText('src/features/frontdesk/actions.ts:13')).toBeVisible();
    await expect.element(sheet.getByText('nextDestination')).toBeVisible();
    await expect.element(sheet.getByRole('link', { name: 'Find it in the audit log' })).toHaveAttribute('href', '/admin/audit?action=frontdesk.check_in');
  });
});
