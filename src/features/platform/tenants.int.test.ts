import type { TestDb } from '@tests/support/db';
import type { PlatformContext } from '@/server/platform';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { reactivateOrganization, resyncOrganization, suspendOrganization } from './tenantActions';
import { parseAuditFilters, parseOrgFilters } from './tenantModel';
import { auditPage, listOrganizations, organizationDetail, searchUsers, userDetail } from './tenantQueries';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  user: null as null | { id: string; publicMetadata: Record<string, unknown> },
  clerk: { getOrganization: vi.fn(), getOrganizationMembershipList: vi.fn() },
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => h.session,
  currentUser: async () => h.user,
  clerkClient: async () => ({ organizations: h.clerk }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const db = () => h.testDb!.db as unknown as DbExecutor;
const ctx = (role: 'support' | 'superadmin' = 'support'): PlatformContext => ({ scope: 'platform', userId: 'user_staff', platformRole: role, requestId: 'req' });

function signIn(role: 'support' | 'superadmin') {
  h.session = { userId: 'user_staff' };
  h.user = { id: 'user_staff', publicMetadata: { platformRole: role } };
}

const member = (orgId: string, userId: string, name: string, extra: Partial<typeof orgMember.$inferInsert> = {}) => ({
  orgId,
  userId,
  clerkMembershipId: `orgmem_${orgId}_${userId}`,
  clerkRole: 'org:member',
  displayName: name,
  email: `${userId}@example.test`,
  clerkCreatedAt: 0,
  clerkUpdatedAt: 0,
  ...extra,
});

async function seed() {
  await systemTransaction(h.testDb!.db, async (tx) => {
    await tx.insert(organization).values([
      { id: ORG, name: 'Himalaya Hotels', slug: 'himalaya', clerkUpdatedAt: 0, createdAt: new Date('2026-01-01T00:00:00Z') },
      { id: 'org_lakeside', name: 'Lakeside 100% Stays', slug: 'lakeside', clerkUpdatedAt: 0, createdAt: new Date('2026-02-01T00:00:00Z') },
      { id: 'org_closed', name: 'Closed Group', clerkUpdatedAt: 0, status: 'suspended', createdAt: new Date('2026-03-01T00:00:00Z') },
    ]);
    const [ktm] = await tx.insert(property).values({ orgId: ORG, slug: 'ktm', name: 'Kathmandu', currentBusinessDate: '2020-01-01' }).returning({ id: property.id });
    await tx.insert(orgMember).values([
      member(ORG, 'user_asha', 'Asha Gurung', { clerkRole: 'org:admin' }),
      member(ORG, 'user_bikash', 'Bikash Rai'),
      member('org_lakeside', 'user_bikash', 'Bikash Rai'),
    ]);
    await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ktm!.id, userId: 'user_bikash', role: 'front_desk', grantedBy: 'user_asha' });
    await tx.insert(auditLog).values([
      { orgId: ORG, actorUserId: 'user_bikash', actorType: 'user', action: 'guest.create', at: new Date('2026-12-01T10:00:00Z') },
      { orgId: ORG, actorUserId: 'user_bikash', actorType: 'user', action: 'folio.post', outcome: 'denied', at: new Date('2026-12-02T10:00:00Z') },
      { orgId: 'org_lakeside', actorUserId: 'user_bikash', actorType: 'user', action: 'guest.update', at: new Date('2026-12-03T10:00:00Z') },
      { orgId: null, actorUserId: 'user_staff', actorType: 'support', action: 'tenant.suspend', entityType: 'organization', entityId: ORG, at: new Date('2026-12-04T10:00:00Z') },
    ]);
  });
}

describe('platform admin: organizations, users and audit', () => {
  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await seed();
    signIn('superadmin');
    h.clerk.getOrganization.mockReset();
    h.clerk.getOrganizationMembershipList.mockReset();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('lists groups newest first, searches name/slug/id literally and filters by status', async () => {
    const all = await listOrganizations(ctx(), parseOrgFilters({}));

    expect(all.rows.map(o => o.id)).toEqual(['org_closed', 'org_lakeside', ORG]);
    expect(all.rows.find(o => o.id === ORG)).toMatchObject({ properties: 1, members: 2 });
    expect(all.next).toBeNull();

    // `%` is matched as itself, not as a wildcard
    expect((await listOrganizations(ctx(), parseOrgFilters({ q: '100%' }))).rows.map(o => o.id)).toEqual(['org_lakeside']);
    expect((await listOrganizations(ctx(), parseOrgFilters({ q: '%' }))).rows.map(o => o.id)).toEqual(['org_lakeside']);
    expect((await listOrganizations(ctx(), parseOrgFilters({ q: 'HIMAL' }))).rows.map(o => o.id)).toEqual([ORG]);
    expect((await listOrganizations(ctx(), parseOrgFilters({ status: 'suspended' }))).rows.map(o => o.id)).toEqual(['org_closed']);
  });

  it('pages with a keyset cursor without skipping or repeating rows', async () => {
    await systemTransaction(h.testDb!.db, async (tx) => {
      // 60 groups created in the same microsecond: only the id breaks the tie
      const at = new Date('2026-06-01T00:00:00Z');
      await tx.insert(organization).values(Array.from({ length: 60 }, (_, i) => ({ id: `org_bulk_${String(i).padStart(2, '0')}`, name: `Bulk ${i}`, clerkUpdatedAt: 0, createdAt: at })));
    });
    const first = await listOrganizations(ctx(), parseOrgFilters({}));

    expect(first.rows).toHaveLength(50);
    expect(first.next).toBeTruthy();

    const second = await listOrganizations(ctx(), parseOrgFilters({ after: first.next! }));
    const ids = [...first.rows, ...second.rows].map(o => o.id);

    expect(ids).toHaveLength(63);
    expect(new Set(ids).size).toBe(63);
    expect(second.next).toBeNull();
  });

  it('shows a group with its properties, business-date drift, members, roles and audit about it', async () => {
    const org = await organizationDetail(ctx(), ORG);

    expect(org).toMatchObject({ id: ORG, status: 'active', suspension: null });
    expect(org!.properties).toEqual([expect.objectContaining({ name: 'Kathmandu', businessDate: '2020-01-01', rooms: 0, inHouse: 0, active: true })]);
    expect(org!.properties[0]!.today > '2020-01-01').toBe(true);
    expect(org!.members.find(m => m.userId === 'user_bikash')!.roles).toEqual([{ propertyName: 'Kathmandu', role: 'front_desk' }]);
    // Its own entries and the platform's entry about it, not another group's
    expect(org!.audit.map(a => a.action)).toEqual(['tenant.suspend', 'folio.post', 'guest.create']);
    expect(org!.audit[1]).toMatchObject({ actorName: 'Bikash Rai', orgName: 'Himalaya Hotels', outcome: 'denied' });

    expect(await organizationDetail(ctx(), 'org_missing')).toBeNull();
  });

  it('finds people across groups and shows one person with every membership and their activity', async () => {
    const found = await searchUsers(ctx(), { q: 'bikash' });

    expect(found.rows).toEqual([expect.objectContaining({ userId: 'user_bikash', name: 'Bikash Rai', orgs: expect.arrayContaining([expect.objectContaining({ id: ORG }), expect.objectContaining({ id: 'org_lakeside' })]) })]);
    expect((await searchUsers(ctx(), { q: 'example.test' })).rows.map(u => u.userId)).toEqual(['user_asha', 'user_bikash']);

    const person = await userDetail(ctx(), 'user_bikash');

    expect(person!.orgs).toHaveLength(2);
    expect(person!.roles).toEqual([expect.objectContaining({ orgId: ORG, propertyName: 'Kathmandu', role: 'front_desk' })]);
    expect(person!.audit.map(a => a.action)).toEqual(['guest.update', 'folio.post', 'guest.create']);
    expect(await userDetail(ctx(), 'user_nobody')).toBeNull();
  });

  it('filters the audit log by group, actor, action prefix, outcome, actor type and UTC days', async () => {
    const actions = async (query: Record<string, string>) => (await auditPage(ctx(), parseAuditFilters(query))).rows.map(a => a.action);

    expect(await actions({})).toEqual(['tenant.suspend', 'guest.update', 'folio.post', 'guest.create']);
    expect(await actions({ org: ORG })).toEqual(['tenant.suspend', 'folio.post', 'guest.create']);
    expect(await actions({ actor: 'user_bikash', action: 'guest.' })).toEqual(['guest.update', 'guest.create']);
    expect(await actions({ outcome: 'denied' })).toEqual(['folio.post']);
    expect(await actions({ actorType: 'support' })).toEqual(['tenant.suspend']);
    expect(await actions({ from: '2026-12-02', to: '2026-12-03' })).toEqual(['guest.update', 'folio.post']);
    // A malformed filter is dropped rather than failing the page
    expect(await actions({ from: 'yesterday', outcome: 'maybe' })).toHaveLength(4);
  });

  it('lets a superadmin suspend and reactivate a group, recording both as platform audit', async () => {
    expect(await suspendOrganization({ input: { id: ORG, reason: 'Unpaid invoices' } })).toEqual({ ok: true, data: { id: ORG, status: 'suspended' } });

    const [suspended] = await db().select().from(organization).where(eq(organization.id, ORG));

    expect(suspended).toMatchObject({ status: 'suspended', suspendedReason: 'Unpaid invoices', suspendedBy: 'user_staff' });
    expect((await organizationDetail(ctx(), ORG))!.suspension).toMatchObject({ reason: 'Unpaid invoices', by: 'user_staff' });

    // Suspending twice is a conflict, not a second entry
    expect(await suspendOrganization({ input: { id: ORG, reason: 'Again' } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    expect(await reactivateOrganization({ input: { id: ORG } })).toEqual({ ok: true, data: { id: ORG, status: 'active' } });

    const [active] = await db().select().from(organization).where(eq(organization.id, ORG));

    expect(active).toMatchObject({ status: 'active', suspendedAt: null, suspendedReason: null, suspendedBy: null });

    const entries = await db().select().from(auditLog).where(eq(auditLog.actorUserId, 'user_staff'));

    expect(entries.filter(e => e.at > new Date('2026-12-05')).map(e => [e.action, e.orgId, e.actorType, e.entityId, e.reason])).toEqual(expect.arrayContaining([
      ['tenant.suspend', null, 'support', ORG, 'Unpaid invoices'],
      ['tenant.reactivate', null, 'support', ORG, null],
    ]));
  });

  it('refuses suspension without a reason, of a missing group, and to support staff', async () => {
    expect(await suspendOrganization({ input: { id: ORG, reason: ' ' } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await suspendOrganization({ input: { id: 'org_missing', reason: 'Fraud' } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await reactivateOrganization({ input: { id: ORG } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    signIn('support');

    expect(await suspendOrganization({ input: { id: ORG, reason: 'Fraud' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const [org] = await db().select({ status: organization.status }).from(organization).where(eq(organization.id, ORG));

    expect(org!.status).toBe('active');
  });

  it('re-syncs a group\'s members from Clerk: adds, updates and removes', async () => {
    const clerkOrg = { id: ORG, name: 'Himalaya Hotels Pvt', slug: 'himalaya', createdAt: 0, updatedAt: 10 };
    h.clerk.getOrganization.mockResolvedValue(clerkOrg);
    h.clerk.getOrganizationMembershipList.mockResolvedValue({
      totalCount: 2,
      data: [
        { id: `orgmem_${ORG}_user_asha`, role: 'org:admin', createdAt: 0, updatedAt: 10, publicUserData: { userId: 'user_asha', firstName: 'Asha', lastName: 'Gurung', identifier: 'asha@example.test' } },
        { id: 'orgmem_new', role: 'org:member', createdAt: 5, updatedAt: 10, publicUserData: { userId: 'user_chandra', firstName: 'Chandra', lastName: 'KC', identifier: 'chandra@example.test' } },
      ],
    });

    const result = await resyncOrganization({ input: { id: ORG } });

    expect(result).toMatchObject({ ok: true, data: { added: 1, removed: 1 } });

    const members = await db().select({ userId: orgMember.userId, status: orgMember.status }).from(orgMember).where(eq(orgMember.orgId, ORG));

    expect(Object.fromEntries(members.map(m => [m.userId, m.status]))).toEqual({ user_asha: 'active', user_bikash: 'removed', user_chandra: 'active' });

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'tenant.resync_clerk'));

    expect(entry).toMatchObject({ orgId: null, entityId: ORG, after: expect.objectContaining({ added: 1, removed: 1, members: 2 }) });

    h.clerk.getOrganization.mockRejectedValue(new Error('offline'));

    expect(await resyncOrganization({ input: { id: ORG } })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { clerk: ['unreachable'] } } });
  });
});
