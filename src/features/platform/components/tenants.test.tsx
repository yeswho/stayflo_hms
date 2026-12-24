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
import { ImpersonateMember } from './ImpersonateMember';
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
  subscription: { planCode: 'starter', planName: 'Starter', status: 'trialing', periodEnd: '2026-12-20' },
  usage: { properties: { used: 1, max: 1 }, rooms: { used: 24, max: 30 } },
  plans: [
    { code: 'starter', name: 'Starter', maxProperties: 1, maxRooms: 30 },
    { code: 'tiny', name: 'Tiny', maxProperties: 1, maxRooms: 10 },
    { code: 'group', name: 'Group', maxProperties: null, maxRooms: null },
  ],
  today: '2026-12-13',
  failedJobs: [],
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
    await wrap(<OrgDetail org={org()} actions={null} subscriptionActions={null} impersonate={null} />);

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
    await wrap(<OrgDetail org={org()} actions={actions} subscriptionActions={null} impersonate={null} />);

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
    await wrap(<OrgDetail org={org({ status: 'suspended', suspension: { at: '2026-12-12T08:00:00.000Z', reason: 'Unpaid invoices', by: 'user_staff' } })} actions={actions} subscriptionActions={null} impersonate={null} />);

    await expect.element(page.getByText('Unpaid invoices · by user_staff')).toBeVisible();

    await page.getByRole('button', { name: 'Re-sync from Clerk' }).click();

    await expect.element(page.getByText('Members re-synced: 1 added, 0 updated, 2 removed.')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Reactivate' }).click();

    await expect.element(page.getByText('Himalaya Hotels is active again.')).toBeInTheDocument();
  });

  it('shows the plan, trial end and usage, and lists recent job errors linked to the queues', async () => {
    await wrap(
      <OrgDetail
        org={org({ failedJobs: [{ key: 'j1', topic: 'night_audit.run', status: 'dead', attempts: 5, error: 'boom', updatedAt: '2026-12-12T10:00:00.000Z' }] })}
        actions={null}
        subscriptionActions={null}
        impersonate={null}
      />,
    );

    await expect.element(page.getByText('Starter', { exact: true })).toBeVisible();
    await expect.element(page.getByText('7 days left')).toBeVisible();
    await expect.element(page.getByText('24 of 30')).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'boom' })).toBeVisible();
    await expect.element(page.getByText('Dead')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Open in queues' })).toHaveAttribute('href', '/admin/queues?org=org_himalaya');
    // No manage permission: no plan buttons; no impersonate permission: no sign-in buttons
    expect(page.getByRole('button', { name: 'Change plan' }).query()).toBeNull();
    expect(page.getByRole('button', { name: /Sign in as/ }).query()).toBeNull();
  });

  it('warns when the chosen plan is below current usage, refuses a past end date, then saves', async () => {
    const change = vi.fn(async () => ({ ok: true as const, data: {} }));
    const extend = vi.fn(async () => ({ ok: true as const, data: { periodEnd: '2027-01-03' } }));
    await wrap(<OrgDetail org={org()} actions={null} subscriptionActions={{ change, extend }} impersonate={null} />);

    await page.getByRole('button', { name: 'Change plan' }).click();
    await page.getByRole('dialog').getByLabelText(/^Plan/).selectOptions('tiny');

    await expect.element(page.getByText('It has 24 rooms; this plan allows 10.')).toBeVisible();

    await userEvent.fill(page.getByLabelText('Trial ends'), '2026-12-01');
    await page.getByRole('button', { name: 'Save plan' }).click();

    expect(change).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('Trial ends'), '2027-01-31');
    await page.getByLabelText('Billing status').selectOptions('active');
    await userEvent.fill(page.getByLabelText('Period ends'), '2027-01-31');
    await page.getByRole('button', { name: 'Save plan' }).click();

    await expect.element(page.getByText('Himalaya Hotels\'s plan is saved.')).toBeInTheDocument();
    expect(change).toHaveBeenCalledWith({ input: { id: 'org_himalaya', planCode: 'tiny', status: 'active', periodEnd: '2027-01-31' } });
    expect(refresh).toHaveBeenCalled();
  });

  it('extends a trial by a number of days and previews the new end', async () => {
    const change = vi.fn();
    const extend = vi.fn(async () => ({ ok: true as const, data: { periodEnd: '2027-01-03' } }));
    await wrap(<OrgDetail org={org()} actions={null} subscriptionActions={{ change, extend }} impersonate={null} />);

    await page.getByRole('button', { name: 'Extend trial' }).click();
    await userEvent.fill(page.getByLabelText('Days to add'), '14');

    await expect.element(page.getByText('2027-01-03')).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Extend trial' }).click();

    await expect.element(page.getByText('Himalaya Hotels\'s trial now ends on 2027-01-03.')).toBeInTheDocument();
    expect(extend).toHaveBeenCalledWith({ input: { id: 'org_himalaya', days: 14 } });
  });

  it('asks support for a reason, then shows the one-time sign-in link', async () => {
    const call = vi.fn(async () => ({ ok: true as const, data: { url: 'https://clerk.example.test/v1/tickets/accept?ticket=t', userName: 'Bikash Rai', linkMinutes: 10, sessionMinutes: 60 } }));
    await wrap(<ImpersonateMember orgId="org_himalaya" userId="user_bikash" name="Bikash Rai" call={call} />);

    await page.getByRole('button', { name: /Sign in as.*Bikash Rai/ }).click();

    await expect.element(page.getByText('Refunds, credit notes, night audit and staff changes are blocked during the session.')).toBeVisible();

    await userEvent.fill(page.getByLabelText('Reason'), 'short');
    await page.getByRole('button', { name: 'Create sign-in link' }).click();

    await expect.element(page.getByText('Give a reason of at least 10 characters.')).toBeVisible();
    expect(call).not.toHaveBeenCalled();

    await userEvent.fill(page.getByLabelText('Reason'), 'Ticket 42: folio total looks wrong');
    await page.getByRole('button', { name: 'Create sign-in link' }).click();

    const open = page.getByRole('link', { name: 'Open session' });

    await expect.element(open).toHaveAttribute('href', 'https://clerk.example.test/v1/tickets/accept?ticket=t');
    await expect.element(open).toHaveAttribute('target', '_blank');
    expect(call).toHaveBeenCalledWith({ input: { id: 'org_himalaya', userId: 'user_bikash', reason: 'Ticket 42: folio total looks wrong' } });
  });

  it('explains a Clerk refusal when the link can\'t be made', async () => {
    const call = vi.fn(async () => ({ ok: false as const, error: { code: 'CONFLICT' as const, message: 'x', fieldErrors: { clerk: ['impersonation'] } } }));
    await wrap(<ImpersonateMember orgId="org_himalaya" userId="user_bikash" name="Bikash Rai" call={call} />);

    await page.getByRole('button', { name: /Sign in as.*Bikash Rai/ }).click();
    await userEvent.fill(page.getByLabelText('Reason'), 'Ticket 42: folio total looks wrong');
    await page.getByRole('button', { name: 'Create sign-in link' }).click();

    await expect.element(page.getByText(/Clerk refused the sign-in link/)).toBeVisible();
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
