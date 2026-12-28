import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bulkAddRooms, createRoomType } from '@/features/inventory/actions';
import { completeSetup, setBaseRate } from '@/features/onboarding/actions';
import { getSetup, pendingSetupSlug, pendingSetupStep } from '@/features/onboarding/queries';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { createProperty } from '@/features/tenancy/actions';
import { organization, orgMember, property, propertyMember, ratePlan, ratePrice } from '@/models/Schema';
import { requireOrgContext, requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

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
// requireTenant/requireOrgContext are React cache()s: outside a request they would keep the first session
vi.mock('react', async importOriginal => ({ ...(await importOriginal<typeof import('react')>()), cache: <F>(fn: F) => fn }));

type Result = { ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string; fieldErrors?: Record<string, string[]> } };

const ORG = 'org_bhumija';
const SLUG = 'janakpur-inn';
const settings = {
  name: 'Janakpur Inn',
  slug: SLUG,
  currency: 'NPR',
  timezone: 'Asia/Kathmandu',
  fiscalCalendar: 'nepal',
  country: 'NP',
  checkinTime: '14:00',
  checkoutTime: '12:00',
  nightAuditTime: '',
  taxId: '',
  address: { line1: '', city: 'Janakpur', district: '', province: 'Madhesh', postalCode: '' },
};
const deluxe = { code: 'DLX', name: 'Deluxe Double', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 };
const single = { code: 'SGL', name: 'Single', baseOccupancy: 1, maxOccupancy: 1, maxAdults: 1, maxChildren: 0 };

describe('setup wizard (Unit 7.2)', () => {
  const db = () => h.testDb!.db;
  const where = { propertySlug: SLUG, propertyId: '' };
  const as = (userId: string, orgRole = 'org:admin') => {
    h.session = { userId, orgId: ORG, orgRole };
  };
  const at = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ ...where, idempotencyKey: crypto.randomUUID(), input });
  const progress = async () => (await getSetup(await requireTenant(SLUG))).current;
  const addType = async (type = deluxe) => {
    const result = await at(createRoomType, type);
    return (result as unknown as { data: { id: string } }).data.id;
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Bhumija Group', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values([['user_owner', 'org:admin'], ['user_fd', 'org:member']].map(([userId, clerkRole]) => ({ orgId: ORG, userId: userId!, clerkRole: clerkRole!, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
    });
    as('user_owner');
    const created = await createProperty({ input: settings, idempotencyKey: crypto.randomUUID() }) as Result;

    expect(created.ok).toBe(true);

    where.propertyId = (created as unknown as { data: { id: string } }).data.id;
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('takes a new property from created to bookable, resuming at the first open step each time', async () => {
    expect(await pendingSetupSlug(await requireOrgContext())).toBe(SLUG);
    expect(await progress()).toBe('room_types');

    const typeId = await addType();

    expect(await progress()).toBe('rooms');
    expect((await at(bulkAddRooms, { roomTypeId: typeId, prefix: '', from: 101, to: 104, floor: '1', features: [] })).ok).toBe(true);
    expect(await progress()).toBe('base_rate');

    const priced = await at(setBaseRate, { taxInclusive: true, prices: [{ roomTypeId: typeId, amount: '4500' }] });

    expect(priced.ok).toBe(true);
    expect(await progress()).toBe('taxes');
    expect(await pendingSetupStep(await requireTenant(SLUG))).toBe('taxes');

    expect((await at(completeSetup, {})).ok).toBe(true);
    expect(await progress()).toBe('done');
    expect(await pendingSetupSlug(await requireOrgContext())).toBeNull();
    expect(await pendingSetupStep(await requireTenant(SLUG))).toBeNull();

    // Bookable: the created BAR plan quotes tonight at the wizard's price
    const ctx = await requireTenant(SLUG);
    const search = await searchAvailability(ctx, { arrival: ctx.businessDate, departure: addDays(ctx.businessDate, 2), adults: 2, children: 0 });

    expect(search.ok).toBe(true);

    const offer = search.ok ? search.types.find(type => type.id === typeId) : undefined;

    expect(offer?.remaining).toBe(4);
    expect(offer?.plans[0]?.code).toBe('BAR');
    expect(offer?.plans[0]?.quote.ok).toBe(true);
    expect(offer?.plans[0]?.quote.nights.map(night => night.roomMinor)).toEqual([450_000n, 450_000n]);
  });

  it('prices the existing base plan rather than adding a second, and a new unpriced type reopens the step', async () => {
    const typeId = await addType();
    await at(setBaseRate, { taxInclusive: false, prices: [{ roomTypeId: typeId, amount: '4500' }] });
    await at(setBaseRate, { taxInclusive: false, prices: [{ roomTypeId: typeId, amount: '5000' }] });

    const plans = await systemTransaction(db(), tx => tx.select({ code: ratePlan.code, taxInclusive: ratePlan.taxInclusive }).from(ratePlan).where(eq(ratePlan.propertyId, where.propertyId)));

    expect(plans).toEqual([{ code: 'BAR', taxInclusive: false }]);

    const tonight = (await requireTenant(SLUG)).businessDate;
    const [price] = await systemTransaction(db(), tx => tx.select({ amount: ratePrice.amountMinor }).from(ratePrice).where(and(eq(ratePrice.roomTypeId, typeId), eq(ratePrice.stayDate, tonight))));

    expect(price?.amount).toBe(500_000n);
    expect((await getSetup(await requireTenant(SLUG))).done.base_rate).toBe(true);

    await addType(single);

    expect((await getSetup(await requireTenant(SLUG))).done.base_rate).toBe(false);
  });

  it('refuses to finish before the earlier steps, or twice, and writes nothing then', async () => {
    const early = await at(completeSetup, {});

    expect(early).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { steps: ['room_types', 'rooms', 'base_rate'] } } });

    const [own] = await systemTransaction(db(), tx => tx.select({ onboardedAt: property.onboardedAt }).from(property).where(eq(property.id, where.propertyId)));

    expect(own?.onboardedAt).toBeNull();

    const typeId = await addType();
    await at(bulkAddRooms, { roomTypeId: typeId, prefix: '', from: 1, to: 2, floor: '', features: [] });
    await at(setBaseRate, { taxInclusive: true, prices: [{ roomTypeId: typeId, amount: '3000' }] });

    expect((await at(completeSetup, {})).ok).toBe(true);
    expect(await at(completeSetup, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('leaves the wizard to those who can set up the property', async () => {
    await systemTransaction(db(), tx => tx.insert(propertyMember).values({ orgId: ORG, propertyId: where.propertyId, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' }));
    as('user_fd', 'org:member');

    expect(await pendingSetupSlug(await requireOrgContext())).toBeNull();
    expect(await at(completeSetup, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await at(setBaseRate, { taxInclusive: true, prices: [{ roomTypeId: crypto.randomUUID(), amount: '1' }] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
