import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bulkAddRooms, createRoom, createRoomType, setRoomActive } from '@/features/inventory/actions';
import { getBilling, getPublicPlans, TRIAL } from '@/features/platform/billingQueries';
import { createProperty, setPropertyActive } from '@/features/tenancy/actions';
import { organization, orgMember, plan, property, room, subscription } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_bhumija';
const OTHER_ORG = 'org_other';
const settings = {
  name: 'Janakpur Inn',
  timezone: 'Asia/Kathmandu',
  fiscalCalendar: 'nepal',
  country: 'NP',
  checkinTime: '14:00',
  checkoutTime: '12:00',
  nightAuditTime: '',
  taxId: '',
  address: { line1: '', city: 'Janakpur', district: '', province: 'Madhesh', postalCode: '' },
};
type At = { propertySlug: string; propertyId: string };
const call = (input: unknown) => ({ input, idempotencyKey: crypto.randomUUID() });
const at = (input: unknown, where: At) => ({ input, ...where, idempotencyKey: crypto.randomUUID() });
const deluxe = { code: 'DLX', name: 'Deluxe Double', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 };

describe('plans, subscriptions and limits (Unit 7.1)', () => {
  const db = () => h.testDb!.db;
  const asOwner = () => {
    h.session = { userId: 'user_owner', orgId: ORG, orgRole: 'org:admin' };
  };
  const onPlan = (code: string, orgId = ORG) =>
    systemTransaction(db(), tx => tx.update(subscription).set({ planCode: code, status: 'active' }).where(eq(subscription.orgId, orgId)));
  const newProperty = async (slug: string) => createProperty(call({ ...settings, slug, currency: 'NPR' }));
  const propertyId = async (slug: string) =>
    (await systemTransaction(db(), tx => tx.select({ id: property.id }).from(property).where(eq(property.slug, slug))))[0]!.id;
  const roomTypeIn = async (slug: string) => {
    const where: At = { propertySlug: slug, propertyId: await propertyId(slug) };
    const created = await createRoomType(at(deluxe, where));
    return { where, typeId: (created as { data: { id: string } }).data.id };
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Bhumija Group', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_owner', clerkRole: 'org:admin', clerkMembershipId: 'm_owner', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
    });
    asOwner();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('seeds the three plans, and starts a 30-day Professional trial for every new group', async () => {
    const plans = await systemTransaction(db(), tx => tx.select({ code: plan.code, maxProperties: plan.maxProperties, maxRooms: plan.maxRooms }).from(plan).orderBy(plan.sort));

    expect(plans).toEqual([
      { code: 'starter', maxProperties: 1, maxRooms: 20 },
      { code: 'professional', maxProperties: 3, maxRooms: 150 },
      { code: 'group', maxProperties: null, maxRooms: null },
    ]);

    const [trial] = await systemTransaction(db(), tx => tx
      .select({ planCode: subscription.planCode, status: subscription.status, days: sql<number>`round(extract(epoch from ${subscription.currentPeriodEnd} - now()) / 86400)::int` })
      .from(subscription)
      .where(eq(subscription.orgId, ORG)));

    expect(trial).toEqual({ planCode: 'professional', status: 'trialing', days: 30 });
  });

  it('starts the trial for the placeholder row property creation inserts as the app role', async () => {
    h.session = { userId: 'user_new', orgId: 'org_brand_new', orgRole: 'org:admin' };

    expect(await newProperty('first')).toMatchObject({ ok: true });

    const [row] = await systemTransaction(db(), tx => tx.select({ status: subscription.status }).from(subscription).where(eq(subscription.orgId, 'org_brand_new')));

    expect(row).toEqual({ status: 'trialing' });
  });

  it('lets a group read only its own subscription, and change none', async () => {
    const own = await tenantTransaction(db(), { orgId: ORG }, tx => tx.select({ orgId: subscription.orgId }).from(subscription));

    expect(own).toEqual([{ orgId: ORG }]);
    await expect(tenantTransaction(db(), { orgId: ORG }, tx => tx.update(subscription).set({ planCode: 'group' }).where(eq(subscription.orgId, ORG))))
      .rejects
      .toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
    await expect(tenantTransaction(db(), { orgId: ORG }, tx => tx.update(plan).set({ maxRooms: 9999 })))
      .rejects
      .toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
  });

  it('refuses a property over the plan, and counts only active ones', async () => {
    await onPlan('starter');

    expect(await newProperty('janakpur')).toMatchObject({ ok: true });
    expect(await newProperty('birgunj')).toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT', fieldErrors: { plan: ['properties'] } } });

    // A deactivated property frees its slot, and can't come back while another one holds it
    expect(await setPropertyActive(call({ propertyId: await propertyId('janakpur'), active: false }))).toMatchObject({ ok: true });
    expect(await newProperty('birgunj')).toMatchObject({ ok: true });
    expect(await setPropertyActive(call({ propertyId: await propertyId('janakpur'), active: true })))
      .toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT' } });

    // Another group's plan is its own
    h.session = { userId: 'user_other', orgId: OTHER_ORG, orgRole: 'org:admin' };

    expect(await newProperty('other-one')).toMatchObject({ ok: true });
  });

  it('refuses rooms over the plan when created, bulk-added or reactivated', async () => {
    await onPlan('starter');
    await newProperty('janakpur');
    const { where, typeId } = await roomTypeIn('janakpur');

    expect(await bulkAddRooms(at({ roomTypeId: typeId, prefix: '', from: 101, to: 121, floor: '1', features: [] }, where)))
      .toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT', fieldErrors: { plan: ['rooms'] } } });
    expect(await bulkAddRooms(at({ roomTypeId: typeId, prefix: '', from: 101, to: 120, floor: '1', features: [] }, where)))
      .toMatchObject({ ok: true, data: { count: 20 } });
    expect(await createRoom(at({ roomTypeId: typeId, number: '201', floor: '2', features: [] }, where)))
      .toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT' } });

    const [first] = await systemTransaction(db(), tx => tx.select({ id: room.id }).from(room).where(eq(room.number, '101')));

    expect(await setRoomActive(at({ id: first!.id, active: false }, where))).toMatchObject({ ok: true });
    expect(await createRoom(at({ roomTypeId: typeId, number: '201', floor: '2', features: [] }, where))).toMatchObject({ ok: true });
    expect(await setRoomActive(at({ id: first!.id, active: true }, where))).toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT' } });

    // Reactivating a room that is active already adds nothing
    const [second] = await systemTransaction(db(), tx => tx.select({ id: room.id }).from(room).where(eq(room.number, '201')));

    expect(await setRoomActive(at({ id: second!.id, active: true }, where)))
      .toMatchObject({ ok: true });
  });

  it('counts a reactivated property\'s rooms against the plan', async () => {
    await onPlan('professional');
    await systemTransaction(db(), tx => tx.update(plan).set({ maxRooms: 10 }).where(eq(plan.code, 'professional')));
    try {
      await newProperty('janakpur');
      await newProperty('birgunj');
      const janakpur = await roomTypeIn('janakpur');
      await bulkAddRooms(at({ roomTypeId: janakpur.typeId, prefix: '', from: 1, to: 6, floor: '1', features: [] }, janakpur.where));
      await setPropertyActive(call({ propertyId: janakpur.where.propertyId, active: false }));
      const birgunj = await roomTypeIn('birgunj');
      await bulkAddRooms(at({ roomTypeId: birgunj.typeId, prefix: '', from: 1, to: 6, floor: '1', features: [] }, birgunj.where));

      expect(await setPropertyActive(call({ propertyId: janakpur.where.propertyId, active: true })))
        .toMatchObject({ ok: false, error: { code: 'PLAN_LIMIT', fieldErrors: { plan: ['rooms'] } } });
    } finally {
      await systemTransaction(db(), tx => tx.update(plan).set({ maxRooms: 150 }).where(eq(plan.code, 'professional')));
    }
  });

  it('shows the billing page the plan, the trial end and the usage', async () => {
    await newProperty('janakpur');
    const now = new Date();

    const billing = await getBilling({ orgId: ORG, userId: 'user_owner', orgRole: 'org:admin' } as never, now);

    expect(billing).toMatchObject({
      orgName: 'Bhumija Group',
      fiscalCalendar: 'nepal',
      subscription: { planCode: 'professional', status: 'trialing' },
      usage: { properties: { used: 1, max: 3 }, rooms: { used: 0, max: 150 } },
      upgrade: { kind: 'contact', methods: ['bank_transfer', 'fonepay'] },
    });
    expect(billing.plans.map(p => [p.code, p.priceMinor])).toEqual([['starter', '250000'], ['professional', '750000'], ['group', '2000000']]);
  });

  it('shows the public home page the plan catalogue with no tenant, matching the trial the trigger starts (Unit 7.5)', async () => {
    expect(await getPublicPlans()).toEqual([
      { code: 'starter', name: 'Starter', maxProperties: 1, maxRooms: 20, priceMinor: '250000', currency: 'NPR' },
      { code: 'professional', name: 'Professional', maxProperties: 3, maxRooms: 150, priceMinor: '750000', currency: 'NPR' },
      { code: 'group', name: 'Group', maxProperties: null, maxRooms: null, priceMinor: '2000000', currency: 'NPR' },
    ]);

    // The page's trial wording follows what migration 0081 does
    await systemTransaction(db(), tx => tx.insert(organization).values({ id: 'org_new', name: 'New', clerkUpdatedAt: 0 }));
    const [sub] = await systemTransaction(db(), tx => tx
      .select({ planCode: subscription.planCode, days: sql<number>`round(extract(epoch from (${subscription.currentPeriodEnd} - now())) / 86400)::int` })
      .from(subscription)
      .where(eq(subscription.orgId, 'org_new')));

    expect(sub).toEqual({ planCode: TRIAL.planCode, days: TRIAL.days });
  });
});
