import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { syncMembersFromClerk } from './clerkResync';

type FakeMembership = { id: string; userId: string; role: string; firstName: string | null; updatedAt: number };

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  clerk: { name: 'Himalaya Hotels', members: [] as FakeMembership[], down: false },
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => h.session,
  clerkClient: async () => ({
    organizations: {
      getOrganization: async ({ organizationId }: { organizationId: string }) => {
        if (h.clerk.down) {
          throw new Error('fetch failed');
        }
        return { id: organizationId, name: h.clerk.name, slug: 'himalaya', createdAt: 1, updatedAt: 2 };
      },
      getOrganizationMembershipList: async ({ limit, offset }: { limit: number; offset: number }) => ({
        data: h.clerk.members.slice(offset, offset + limit).map(m => ({
          id: m.id,
          role: m.role,
          createdAt: 10,
          updatedAt: m.updatedAt,
          publicUserData: { userId: m.userId, firstName: m.firstName, lastName: null, identifier: `${m.userId}@example.com` },
        })),
        totalCount: h.clerk.members.length,
      }),
    },
  }),
}));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const as = (userId: string, orgRole = 'org:admin') => {
  h.session = { userId, orgId: ORG, orgRole };
};

describe('sync members from Clerk (Staff page)', () => {
  let hotel: string;
  const db = () => h.testDb!.db;
  const members = async () => (await db().select({ userId: orgMember.userId, role: orgMember.clerkRole, status: orgMember.status, name: orgMember.displayName }).from(orgMember).where(eq(orgMember.orgId, ORG)).orderBy(orgMember.userId));
  const roles = async () => (await db().select({ userId: propertyMember.userId, role: propertyMember.role }).from(propertyMember).orderBy(propertyMember.userId));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.clerk = {
      name: 'Himalaya Hotels',
      down: false,
      members: [
        { id: 'mem_owner', userId: 'user_owner', role: 'org:admin', firstName: 'Owner', updatedAt: 10 },
        { id: 'mem_sita', userId: 'user_sita', role: 'org:member', firstName: 'Sita', updatedAt: 10 },
      ],
    };
    // A reset database: the organization exists (a property was created), its members don't
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 });
      const [row] = await tx.insert(property).values({ orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-13' }).returning({ id: property.id });
      hotel = row!.id;
    });
    as('user_owner');
  });

  afterAll(async () => {
    await h.testDb!.close();
  });

  it('brings back the members Clerk has, and is a no-op when run again', async () => {
    expect(await syncMembersFromClerk()).toEqual({ ok: true, data: { added: 2, updated: 0, removed: 0, unchanged: 0 } });
    expect(await members()).toEqual([
      { userId: 'user_owner', role: 'org:admin', status: 'active', name: 'Owner' },
      { userId: 'user_sita', role: 'org:member', status: 'active', name: 'Sita' },
    ]);
    expect((await db().select().from(organization))[0]).toMatchObject({ name: 'Himalaya Hotels' });

    expect(await syncMembersFromClerk()).toEqual({ ok: true, data: { added: 0, updated: 0, removed: 0, unchanged: 2 } });

    const audits = await db().select().from(auditLog).where(and(eq(auditLog.orgId, ORG), eq(auditLog.action, 'staff.sync_clerk')));

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({ actorUserId: 'user_owner', entityId: ORG, outcome: 'succeeded' });
  });

  it('updates changed roles, removes members gone from Clerk with their property roles, and keeps the others\' roles', async () => {
    h.clerk.members.push({ id: 'mem_ram', userId: 'user_ram', role: 'org:member', firstName: 'Ram', updatedAt: 10 });
    await syncMembersFromClerk();
    await db().insert(propertyMember).values([
      { orgId: ORG, propertyId: hotel, userId: 'user_sita', role: 'front_desk', grantedBy: 'user_owner' },
      { orgId: ORG, propertyId: hotel, userId: 'user_ram', role: 'waiter', grantedBy: 'user_owner' },
    ]);

    // In Clerk: Sita made an admin, Ram removed (both webhooks missed)
    h.clerk.members = h.clerk.members.filter(m => m.userId !== 'user_ram').map(m => m.userId === 'user_sita' ? { ...m, role: 'org:admin', updatedAt: 20 } : m);

    expect(await syncMembersFromClerk()).toEqual({ ok: true, data: { added: 0, updated: 1, removed: 1, unchanged: 1 } });
    expect(await members()).toEqual([
      { userId: 'user_owner', role: 'org:admin', status: 'active', name: 'Owner' },
      { userId: 'user_ram', role: 'org:member', status: 'removed', name: 'Ram' },
      { userId: 'user_sita', role: 'org:admin', status: 'active', name: 'Sita' },
    ]);
    expect(await roles()).toEqual([{ userId: 'user_sita', role: 'front_desk' }]);
  });

  it('reads every page of a large organization', async () => {
    h.clerk.members = Array.from({ length: 230 }, (_, i) => ({ id: `mem_${i}`, userId: `user_${String(i).padStart(3, '0')}`, role: 'org:member', firstName: null, updatedAt: 10 }));

    expect(await syncMembersFromClerk()).toMatchObject({ ok: true, data: { added: 230 } });
    expect(await members()).toHaveLength(230);
  });

  it('is for organization admins only, and writes nothing when Clerk can\'t be reached', async () => {
    as('user_sita', 'org:member');

    expect(await syncMembersFromClerk()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await db().select().from(auditLog).where(eq(auditLog.outcome, 'denied'))).toHaveLength(1);

    as('user_owner');
    h.clerk.down = true;

    expect(await syncMembersFromClerk()).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { clerk: ['unreachable'] } } });
    expect(await members()).toEqual([]);
  });
});
