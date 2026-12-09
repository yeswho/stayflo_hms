import type { TestDb } from '@tests/support/db';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember, ratePlan } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { createRatePlan, setRatePlanActive, updateRatePlan } from './actions';
import { DEFAULT_POLICY } from './policy';
import { getRatePlans } from './queries';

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

async function pgCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

const plan = (code: string, pricing: object = { kind: 'base' }, extra: object = {}) => ({
  code,
  name: `Plan ${code}`,
  mealPlan: 'CP',
  taxInclusive: false,
  pricing,
  cancellationPolicy: DEFAULT_POLICY,
  ...extra,
});

describe('rate plans (Unit 1.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', kathmandu: '', otherOrgHotel: '' };
  const at = (input: unknown, propertyId = ids.pokhara, propertySlug = 'pokhara') =>
    ({ input, propertySlug, propertyId, idempotencyKey: crypto.randomUUID() });
  const created = async (input: unknown) => {
    const result = await createRatePlan(at(input));

    expect(result).toMatchObject({ ok: true });

    return (result as { data: { id: string } }).data.id;
  };
  const row = async (id: string) => (await db().select().from(ratePlan).where(eq(ratePlan.id, id)))[0]!;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (orgId: string, userId: string, clerkRole = 'org:member') =>
      ({ orgId, userId, clerkRole, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values([
        member(ORG, 'user_owner', 'org:admin'),
        member(ORG, 'user_gm'),
        member(ORG, 'user_rm'),
        member(ORG, 'user_fd'),
        member(OTHER_ORG, 'user_other_admin', 'org:admin'),
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-08' },
        { orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-08' },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other Pokhara', currentBusinessDate: '2026-12-08' },
      ]).returning({ id: property.id, orgId: property.orgId, slug: property.slug });
      ids.pokhara = rows.find(r => r.orgId === ORG && r.slug === 'pokhara')!.id;
      ids.kathmandu = rows.find(r => r.slug === 'kathmandu')!.id;
      ids.otherOrgHotel = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
    as('user_rm');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('create', () => {
    it('creates a base plan and plans derived from it by percent or amount, stored as basis points and paisa', async () => {
      const bar = await created(plan('bar'));
      const nonRef = await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }, {
        cancellationPolicy: { type: 'non_refundable' },
      }));
      const corp = await created(plan('CORP', { kind: 'amount', parentId: bar, amount: '-500.50' }, {
        cancellationPolicy: { type: 'free_until', before: { value: 48, unit: 'hours' }, fee: { type: 'amount', amount: '1500' } },
      }));

      expect(await row(bar)).toMatchObject({ code: 'BAR', parentId: null, derivation: 'none', derivationValue: 0n, mealPlan: 'CP' });
      expect(await row(nonRef)).toMatchObject({ parentId: bar, derivation: 'percent', derivationValue: -1000n, cancellationPolicy: { type: 'non_refundable' } });
      expect(await row(corp)).toMatchObject({
        derivation: 'amount',
        derivationValue: -500_50n,
        cancellationPolicy: { type: 'free_until', before: { value: 48, unit: 'hours' }, fee: { type: 'amount', minor: '150000' } },
      });

      const [entry] = await db().select().from(auditLog).where(and(eq(auditLog.action, 'rate_plan.created'), eq(auditLog.entityId, corp)));

      expect(entry!.after).toMatchObject({ code: 'CORP', derivationValue: '-50050' });
    });

    it('refuses a code already used at the property, but allows it at another property', async () => {
      await created(plan('BAR'));

      expect(await createRatePlan(at(plan('bar')))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { code: ['taken'] } } });

      as('user_owner', 'org:admin');

      expect(await createRatePlan(at(plan('BAR'), ids.kathmandu, 'kathmandu'))).toMatchObject({ ok: true });
    });

    it('refuses more decimals than the property currency has', async () => {
      const bar = await created(plan('BAR'));

      expect(await createRatePlan(at(plan('CORP', { kind: 'amount', parentId: bar, amount: '10.555' }))))
        .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { amount: ['decimals'] } } });
    });

    it('lets the GM, revenue manager and org admin manage plans, but not the front desk', async () => {
      as('user_fd');

      expect(await createRatePlan(at(plan('BAR')))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

      as('user_gm');

      expect(await createRatePlan(at(plan('BAR')))).toMatchObject({ ok: true });
    });
  });

  describe('derivation rules', () => {
    it('refuses to derive from a derived plan (one level deep)', async () => {
      const bar = await created(plan('BAR'));
      const nonRef = await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }));

      expect(await createRatePlan(at(plan('DEEP', { kind: 'percent', parentId: nonRef, percent: '-5' }))))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { parentId: ['parent_derived'] } } });
    });

    it('keeps a plan with derived plans a base plan, and refuses a plan as its own parent', async () => {
      const bar = await created(plan('BAR'));
      const rack = await created(plan('RACK'));
      await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }));

      expect(await updateRatePlan(at({ id: bar, ...plan('BAR', { kind: 'percent', parentId: rack, percent: '5' }) })))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { pricing: ['has_children'] } } });
      expect(await updateRatePlan(at({ id: rack, ...plan('RACK', { kind: 'percent', parentId: rack, percent: '5' }) })))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { parentId: ['parent_self'] } } });
    });

    it('refuses a parent at another property or in another org as not found', async () => {
      as('user_owner', 'org:admin');
      const kathmanduBar = (await createRatePlan(at(plan('BAR'), ids.kathmandu, 'kathmandu')) as { data: { id: string } }).data.id;

      expect(await createRatePlan(at(plan('NREF', { kind: 'percent', parentId: kathmanduBar, percent: '-10' }))))
        .toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

      as('user_other_admin', 'org:admin', OTHER_ORG);
      const otherBar = (await createRatePlan(at(plan('BAR'), ids.otherOrgHotel)) as { data: { id: string } }).data.id;
      as('user_rm');

      expect(await createRatePlan(at(plan('NREF', { kind: 'percent', parentId: otherBar, percent: '-10' }))))
        .toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await updateRatePlan(at({ id: otherBar, ...plan('BAR') }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('lets a derived plan become a base plan, and audits only what changed', async () => {
      const bar = await created(plan('BAR'));
      const nonRef = await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }));

      expect(await updateRatePlan(at({ id: nonRef, ...plan('NREF', { kind: 'base' }, { name: 'Non-refundable' }) })))
        .toMatchObject({ ok: true, data: { changed: ['name', 'parentId', 'derivation', 'derivationValue'] } });
      expect(await row(nonRef)).toMatchObject({ parentId: null, derivation: 'none', derivationValue: 0n });

      const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'rate_plan.updated'));

      expect(entry!.before).toEqual({ name: 'Plan NREF', parentId: bar, derivation: 'percent', derivationValue: '-1000' });
      expect(entry!.after).toEqual({ name: 'Non-refundable', parentId: null, derivation: 'none', derivationValue: '0' });
    });

    it('is backed by the database: the trigger refuses a second level even without the service', async () => {
      const bar = await created(plan('BAR'));
      const nonRef = await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }));
      const insertDeep = tenantTransaction(db(), { orgId: ORG }, tx => tx.insert(ratePlan).values({
        orgId: ORG,
        propertyId: ids.pokhara,
        code: 'DEEP',
        name: 'Deep',
        parentId: nonRef,
        derivation: 'percent',
        derivationValue: -500n,
        cancellationPolicy: DEFAULT_POLICY,
      }));

      expect(await pgCode(insertDeep)).toBe('23514');

      const reparentBase = tenantTransaction(db(), { orgId: ORG }, tx =>
        tx.update(ratePlan).set({ parentId: nonRef, derivation: 'percent', derivationValue: 100n }).where(eq(ratePlan.id, bar)));

      expect(await pgCode(reparentBase)).toBe('23514');
    });
  });

  describe('activation', () => {
    it('refuses to deactivate a base plan while active plans derive from it, or to derive from an inactive one', async () => {
      const bar = await created(plan('BAR'));
      const nonRef = await created(plan('NREF', { kind: 'percent', parentId: bar, percent: '-10' }));

      expect(await setRatePlanActive(at({ id: bar, active: false })))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { active: ['has_active_children'] } } });

      expect(await setRatePlanActive(at({ id: nonRef, active: false }))).toMatchObject({ ok: true });
      expect(await setRatePlanActive(at({ id: bar, active: false }))).toMatchObject({ ok: true });

      expect(await setRatePlanActive(at({ id: nonRef, active: true })))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { active: ['parent_inactive'] } } });
      expect(await createRatePlan(at(plan('CORP', { kind: 'amount', parentId: bar, amount: '-100' }))))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { parentId: ['parent_inactive'] } } });

      expect(await setRatePlanActive(at({ id: bar, active: true }))).toMatchObject({ ok: true });
      expect(await setRatePlanActive(at({ id: nonRef, active: true }))).toMatchObject({ ok: true });
    });

    it('never deletes: the app role has no DELETE on rate_plan', async () => {
      const bar = await created(plan('BAR'));

      expect(await pgCode(tenantTransaction(db(), { orgId: ORG }, tx => tx.delete(ratePlan).where(eq(ratePlan.id, bar))))).toBe('42501');
    });
  });

  describe('list', () => {
    it('lists base plans each followed by their derived plans, with amounts as decimal strings', async () => {
      const rack = await created(plan('RACK', { kind: 'base' }, { sort: 1 }));
      const bar = await created(plan('BAR'));
      await created(plan('CORP', { kind: 'amount', parentId: bar, amount: '-500.5' }));
      await created(plan('NREF', { kind: 'percent', parentId: rack, percent: '-12.5' }, {
        cancellationPolicy: { type: 'free_until', before: { value: 2, unit: 'days' }, fee: { type: 'percent', percent: '50' } },
      }));

      const ctx = { orgId: ORG, propertyId: ids.pokhara, currency: 'NPR' } as TenantContext;
      const { plans } = await getRatePlans(ctx);

      expect(plans.map(p => p.code)).toEqual(['BAR', 'CORP', 'RACK', 'NREF']);
      expect(plans[1]!.pricing).toEqual({ kind: 'amount', parentId: bar, amount: '-500.50' });
      expect(plans[3]!.pricing).toEqual({ kind: 'percent', parentId: rack, percent: '-12.5' });
      expect(plans[3]!.cancellationPolicy).toEqual({ type: 'free_until', before: { value: 2, unit: 'days' }, fee: { type: 'percent', percent: '50' } });
    });
  });
});
