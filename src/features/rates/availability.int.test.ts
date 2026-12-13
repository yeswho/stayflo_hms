import type { TestDb } from '@tests/support/db';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { organization, orgMember, property, propertyMember, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { createRatePlan, setPrices, setRatePlanActive, setRestrictions } from './actions';
import { DEFAULT_POLICY } from './policy';
import { searchAvailability } from './searchAvailability';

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
const TODAY = '2026-12-07';
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

describe('availability search (Unit 1.5)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', other: '', dlx: '', std: '', closed: '', otherType: '', bar: '', corp: '' };
  const at = (input: unknown) => ({ input, propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID() });
  const ctx = (orgId = ORG, propertyId = ids.pokhara) => ({ orgId, propertyId, currency: 'NPR', businessDate: TODAY }) as TenantContext;
  const search = (extra: object = {}) => searchAvailability(ctx(), { arrival: TODAY, departure: addDays(TODAY, 3), adults: 2, children: 0, ...extra });
  /** Writes counters directly, as the superuser (bookings arrive in Unit 2.2). */
  const counters = (roomTypeId: string, night: string, values: Partial<{ sold: number; outOfOrder: number; overbookAllowance: number }>) =>
    db().update(roomTypeInventory).set(values).where(and(eq(roomTypeInventory.roomTypeId, roomTypeId), eq(roomTypeInventory.stayDate, night)));
  const typeOf = async (code: string, extra: object = {}) => {
    const result = await search(extra);
    if (!result.ok) {
      throw new Error(result.reason);
    }
    return result.types.find(type => type.code === code)!;
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_rm', clerkRole: 'org:member', clerkMembershipId: 'm_rm', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other', currentBusinessDate: TODAY },
      ]).returning({ id: property.id, orgId: property.orgId });
      ids.pokhara = rows.find(r => r.orgId === ORG)!.id;
      ids.other = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'user_rm' });
      const type = (orgId: string, propertyId: string, code: string, sort: number, extra: object = {}) =>
        ({ orgId, propertyId, code, name: `Type ${code}`, baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1, sort, ...extra });
      const types = await tx.insert(roomType).values([
        type(ORG, ids.pokhara, 'DLX', 1),
        type(ORG, ids.pokhara, 'STD', 0, { maxOccupancy: 2, maxAdults: 2, maxChildren: 0 }),
        type(ORG, ids.pokhara, 'OLD', 2, { isActive: false }),
        type(OTHER_ORG, ids.other, 'DLX', 0),
      ]).returning({ id: roomType.id, orgId: roomType.orgId, code: roomType.code, propertyId: roomType.propertyId });
      ids.dlx = types.find(t => t.orgId === ORG && t.code === 'DLX')!.id;
      ids.std = types.find(t => t.code === 'STD')!.id;
      ids.closed = types.find(t => t.code === 'OLD')!.id;
      ids.otherType = types.find(t => t.orgId === OTHER_ORG)!.id;
      // 5 DLX and 3 STD rooms for the next 10 nights only (the horizon job is not under test here)
      await tx.insert(roomTypeInventory).values(types.flatMap(t => Array.from({ length: 10 }, (_, i) => ({
        orgId: t.orgId,
        propertyId: t.propertyId,
        roomTypeId: t.id,
        stayDate: addDays(TODAY, i),
        physical: t.code === 'STD' ? 3 : 5,
      }))));
    });
    h.session = { userId: 'user_rm', orgId: ORG, orgRole: 'org:member' };
    const plan = async (code: string, pricing: object) =>
      ((await createRatePlan(at({ code, name: code, mealPlan: 'CP', taxInclusive: false, pricing, cancellationPolicy: DEFAULT_POLICY }))) as { data: { id: string } }).data.id;
    ids.bar = await plan('BAR', { kind: 'base' });
    ids.corp = await plan('CORP', { kind: 'percent', parentId: ids.bar, percent: '-10' });
    await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx, ids.std], from: TODAY, to: addDays(TODAY, 9), weekdays: ALL_DAYS, change: { mode: 'set', amount: '10000', extraAdult: '1500', extraChild: '' } }));
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('counts the rooms left on the tightest night of the stay, with out-of-order rooms and overbooking', async () => {
    await counters(ids.dlx, TODAY, { sold: 1 });
    await counters(ids.dlx, addDays(TODAY, 1), { sold: 3, outOfOrder: 1 });
    await counters(ids.dlx, addDays(TODAY, 3), { sold: 5 }); // the departure day is not a stay night

    expect(await typeOf('DLX')).toMatchObject({ remaining: 1, overbooking: false });

    await counters(ids.dlx, addDays(TODAY, 2), { sold: 5, overbookAllowance: 2 });

    expect(await typeOf('DLX')).toMatchObject({ remaining: 1, overbooking: true });

    await counters(ids.dlx, addDays(TODAY, 1), { sold: 4, outOfOrder: 1 });

    expect(await typeOf('DLX')).toMatchObject({ remaining: 0 });
  });

  it('lists active room types in sort order, and nothing from inactive types or other orgs', async () => {
    const result = await search();

    expect(result.ok && result.types.map(t => t.code)).toEqual(['STD', 'DLX']);

    const other = await searchAvailability(ctx(OTHER_ORG, ids.other), { arrival: TODAY, departure: addDays(TODAY, 1), adults: 1, children: 0 });

    expect(other.ok && other.types.map(t => [t.code, t.plans.length])).toEqual([['DLX', 0]]);
  });

  it('quotes every active plan, deriving from the base plan\'s prices and charging extra guests', async () => {
    const dlx = await typeOf('DLX', { adults: 3 });

    expect(dlx.plans.map(p => [p.code, p.quote.ok && p.quote.totalMinor])).toEqual([
      ['BAR', 3n * (10_000_00n + 1_500_00n)],
      ['CORP', 3n * (9_000_00n + 1_500_00n)],
    ]);

    await setRatePlanActive(at({ id: ids.corp, active: false }));

    expect((await typeOf('DLX')).plans.map(p => p.code)).toEqual(['BAR']);
  });

  it('explains why a plan can\'t be sold: occupancy, minimum stay, closed to departure, missing prices', async () => {
    await setRestrictions(at({ ratePlanId: ids.corp, roomTypeId: null, from: TODAY, to: TODAY, weekdays: ALL_DAYS, minLos: 4, maxLos: null, cta: false, ctd: false, stopSell: false }));
    await setRestrictions(at({ ratePlanId: null, roomTypeId: ids.dlx, from: addDays(TODAY, 3), to: addDays(TODAY, 3), weekdays: ALL_DAYS, minLos: null, maxLos: null, cta: false, ctd: true, stopSell: false }));

    const dlx = await typeOf('DLX');

    expect(dlx.plans.map(p => (p.quote.ok ? 'ok' : p.quote.problems.map(x => x.reason)))).toEqual([['ctd'], ['min_los', 'ctd']]);
    expect((await typeOf('STD', { adults: 3 })).plans[0]!.quote).toMatchObject({
      ok: false,
      problems: [{ reason: 'occupancy', limit: 'max_occupancy', value: 2 }, { reason: 'occupancy', limit: 'max_adults', value: 2 }],
    });

    const beyondPrices = await typeOf('STD', { arrival: addDays(TODAY, 9), departure: addDays(TODAY, 11) });

    expect(beyondPrices.plans[0]!.quote).toEqual({
      ok: false,
      problems: [{ reason: 'no_price', night: addDays(TODAY, 10) }],
      nights: [{ night: addDays(TODAY, 9), roomMinor: 10_000_00n, extrasMinor: 0n, totalMinor: 10_000_00n }],
    });
    // No inventory row for that night either: nothing to sell
    expect(beyondPrices.remaining).toBe(0);
  });

  it('refuses past arrivals and stays beyond the horizon', async () => {
    expect(await search({ arrival: addDays(TODAY, -1) })).toEqual({ ok: false, reason: 'past', date: TODAY });
    expect(await search({ arrival: addDays(TODAY, 728), departure: addDays(TODAY, 731) })).toEqual({ ok: false, reason: 'beyond_horizon', date: addDays(TODAY, 729) });
  });
});
