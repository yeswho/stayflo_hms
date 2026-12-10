import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { auditLog, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { action } from '@/server/action';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { setPropertyRole } from './actions';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const OTHER_ORG = 'org_other';
const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};

// Property-scoped actions guarded by permissions from the matrix, to check access through grants.
const refundPayment = action(
  { name: 'payment.refund', scope: 'property', permission: 'payment.refund', input: z.object({}) },
  async ({ audit }) => {
    await audit({ action: 'payment.refund' });
    return 'refunded';
  },
);
const createReservation = action(
  { name: 'reservation.create', scope: 'property', permission: 'reservation.create', input: z.object({}) },
  async ({ ctx, audit }) => {
    await audit({ action: 'reservation.create' });
    return ctx.role;
  },
);

describe('staff roles (Unit 0.5)', () => {
  let kathmandu: string;
  let pokhara: string;
  let otherOrgProperty: string;

  const db = () => h.testDb!.db;
  const roleOf = async (userId: string, propertyId: string) =>
    (await db().select({ role: propertyMember.role }).from(propertyMember).where(and(eq(propertyMember.userId, userId), eq(propertyMember.propertyId, propertyId))))[0]?.role ?? null;
  const grant = (userId: string, propertyId: string, role: string | null) =>
    setPropertyRole({ input: { userId, propertyId, role } });
  const atKathmandu = { input: {}, propertySlug: 'kathmandu', get propertyId() {
    return kathmandu;
  } };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (orgId: string, userId: string, clerkRole = 'org:member', status: 'active' | 'removed' = 'active') =>
      ({ orgId, userId, clerkRole, status, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 0 }]);
      await tx.insert(orgMember).values([
        member(ORG, 'user_owner', 'org:admin'),
        member(ORG, 'user_gm'),
        member(ORG, 'user_gm2'),
        member(ORG, 'user_fd'),
        member(ORG, 'user_new'),
        member(ORG, 'user_left', 'org:member', 'removed'),
        member(OTHER_ORG, 'user_elsewhere'),
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-07' },
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-07' },
        { orgId: OTHER_ORG, slug: 'kathmandu', name: 'Other', currentBusinessDate: '2026-12-07' },
      ]).returning({ id: property.id, slug: property.slug, orgId: property.orgId });
      kathmandu = rows.find(r => r.orgId === ORG && r.slug === 'kathmandu')!.id;
      pokhara = rows.find(r => r.slug === 'pokhara')!.id;
      otherOrgProperty = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: kathmandu, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: kathmandu, userId: 'user_gm2', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: kathmandu, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('granting', () => {
    it('lets an org admin grant any role, including GM, and audits it', async () => {
      as('user_owner', 'org:admin');

      expect(await grant('user_new', pokhara, 'general_manager')).toMatchObject({ ok: true });
      expect(await roleOf('user_new', pokhara)).toBe('general_manager');

      const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'staff.role_granted'));

      expect(entry).toMatchObject({
        actorUserId: 'user_owner',
        entityType: 'property_member',
        entityId: `${pokhara}:user_new`,
        before: { role: null },
        after: { role: 'general_manager' },
      });
    });

    it('lets a GM grant and change roles below GM at their property', async () => {
      as('user_gm');

      expect(await grant('user_new', kathmandu, 'hk_attendant')).toMatchObject({ ok: true });
      expect(await grant('user_fd', kathmandu, 'night_auditor')).toMatchObject({ ok: true });
      expect(await roleOf('user_new', kathmandu)).toBe('hk_attendant');
      expect(await roleOf('user_fd', kathmandu)).toBe('night_auditor');
    });

    it('lets a GM grant the restaurant roles (Unit 5.1)', async () => {
      as('user_gm');

      expect(await grant('user_new', kathmandu, 'kitchen_staff')).toMatchObject({ ok: true });
      expect(await grant('user_fd', kathmandu, 'waiter')).toMatchObject({ ok: true });
      expect(await roleOf('user_new', kathmandu)).toBe('kitchen_staff');
      expect(await roleOf('user_fd', kathmandu)).toBe('waiter');
    });

    it('lets a GM revoke a role below GM, and audits the revocation', async () => {
      as('user_gm');

      expect(await grant('user_fd', kathmandu, null)).toMatchObject({ ok: true, data: { role: null } });
      expect(await roleOf('user_fd', kathmandu)).toBeNull();
      expect(await db().select().from(auditLog).where(eq(auditLog.action, 'staff.role_revoked'))).toEqual([
        expect.objectContaining({ before: { role: 'front_desk' }, after: { role: null } }),
      ]);
    });
  });

  describe('rules (PRD FR-2.2)', () => {
    it('stops a GM from granting the GM role', async () => {
      as('user_gm');

      expect(await grant('user_new', kathmandu, 'general_manager')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await roleOf('user_new', kathmandu)).toBeNull();
    });

    it('stops a GM from changing or revoking another GM', async () => {
      as('user_gm');

      expect(await grant('user_gm2', kathmandu, 'front_desk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await grant('user_gm2', kathmandu, null)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await roleOf('user_gm2', kathmandu)).toBe('general_manager');
    });

    it('stops a GM from granting at a property where they are not GM', async () => {
      as('user_gm');

      expect(await grant('user_new', pokhara, 'front_desk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    });

    it('stops anyone, even an org admin, from changing their own access', async () => {
      as('user_owner', 'org:admin');

      expect(await grant('user_owner', kathmandu, 'front_desk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

      as('user_gm');

      expect(await grant('user_gm', kathmandu, null)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    });

    it('refuses users who are not active members of the organization', async () => {
      as('user_owner', 'org:admin');

      expect(await grant('user_left', kathmandu, 'front_desk')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await grant('user_elsewhere', kathmandu, 'front_desk')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('cannot reach a property of another organization', async () => {
      as('user_owner', 'org:admin');

      expect(await grant('user_new', otherOrgProperty, 'front_desk')).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('refuses the action outright, and audits it, for users without staff.manage anywhere', async () => {
      as('user_fd');

      expect(await grant('user_new', kathmandu, 'front_desk')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select().from(auditLog)).toEqual([
        expect.objectContaining({ actorUserId: 'user_fd', action: 'staff.manage', outcome: 'denied' }),
      ]);
    });

    it('rejects an unknown role', async () => {
      as('user_owner', 'org:admin');

      expect(await grant('user_new', kathmandu, 'owner')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  describe('property access through grants', () => {
    it('lets a front desk user act at their property, with their role in the context', async () => {
      as('user_fd');

      expect(await createReservation(atKathmandu)).toEqual({ ok: true, data: 'front_desk' });
    });

    it('PRD FR-2.4 AC: a front desk user calling payment.refund directly gets FORBIDDEN, and it is audited', async () => {
      as('user_fd');

      expect(await refundPayment(atKathmandu)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select().from(auditLog)).toEqual([
        expect.objectContaining({ actorUserId: 'user_fd', propertyId: kathmandu, action: 'payment.refund', outcome: 'denied' }),
      ]);
    });

    it('denies a property the user has no grant for', async () => {
      as('user_fd');

      expect(await createReservation({ input: {}, propertySlug: 'pokhara', propertyId: pokhara })).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    });

    it('applies a revoked role on the very next request', async () => {
      as('user_gm');
      await grant('user_fd', kathmandu, null);
      as('user_fd');

      expect(await createReservation(atKathmandu)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    });
  });
});
