import type { TestDb } from '@tests/support/db';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember, ratePrice, rateRestriction, roomType } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { createRatePlan, setPrices, setRestrictions } from './actions';
import { DEFAULT_POLICY } from './policy';
import { getRateGrid } from './queries';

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
const TODAY = '2026-12-07'; // a Monday
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const FRI_SAT = [5, 6];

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

describe('rate grid (Unit 1.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', otherOrgHotel: '', dlx: '', std: '', otherType: '', bar: '', nref: '' };
  const at = (input: unknown) => ({ input, propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID() });
  const ctx = () => ({ orgId: ORG, propertyId: ids.pokhara, currency: 'NPR', businessDate: TODAY }) as TenantContext;
  const set = (amount: string, extra: { extraAdult?: string; extraChild?: string } = {}) =>
    ({ mode: 'set', amount, extraAdult: extra.extraAdult ?? '', extraChild: extra.extraChild ?? '' });
  const prices = async (typeId: string) => db()
    .select({ night: ratePrice.stayDate, amount: ratePrice.amountMinor, extraAdult: ratePrice.extraAdultMinor })
    .from(ratePrice)
    .where(and(eq(ratePrice.ratePlanId, ids.bar), eq(ratePrice.roomTypeId, typeId)))
    .orderBy(asc(ratePrice.stayDate));
  const restriction = (extra: object = {}) => ({
    ratePlanId: null,
    roomTypeId: null,
    from: TODAY,
    to: TODAY,
    weekdays: ALL_DAYS,
    minLos: null,
    maxLos: null,
    cta: false,
    ctd: false,
    stopSell: false,
    ...extra,
  });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (orgId: string, userId: string, clerkRole = 'org:member') =>
      ({ orgId, userId, clerkRole, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values([member(ORG, 'user_rm'), member(ORG, 'user_fd'), member(OTHER_ORG, 'user_other_admin', 'org:admin')]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other Pokhara', currentBusinessDate: TODAY },
      ]).returning({ id: property.id, orgId: property.orgId });
      ids.pokhara = rows.find(r => r.orgId === ORG)!.id;
      ids.otherOrgHotel = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'user_rm' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_rm' },
      ]);
      const type = (orgId: string, propertyId: string, code: string, sort: number) =>
        ({ orgId, propertyId, code, name: `Type ${code}`, baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, sort });
      const types = await tx.insert(roomType).values([
        type(ORG, ids.pokhara, 'DLX', 1),
        type(ORG, ids.pokhara, 'STD', 0),
        type(OTHER_ORG, ids.otherOrgHotel, 'DLX', 0),
      ]).returning({ id: roomType.id, orgId: roomType.orgId, code: roomType.code });
      ids.dlx = types.find(t => t.orgId === ORG && t.code === 'DLX')!.id;
      ids.std = types.find(t => t.code === 'STD')!.id;
      ids.otherType = types.find(t => t.orgId === OTHER_ORG)!.id;
    });
    as('user_rm');
    const plan = async (code: string, pricing: object) =>
      ((await createRatePlan(at({ code, name: code, mealPlan: 'CP', taxInclusive: false, pricing, cancellationPolicy: DEFAULT_POLICY }))) as { data: { id: string } }).data.id;
    ids.bar = await plan('BAR', { kind: 'base' });
    ids.nref = await plan('NREF', { kind: 'percent', parentId: ids.bar, percent: '-10' });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('prices', () => {
    it('sets prices only on the weekdays in the mask, for every chosen room type, in one edit', async () => {
      const result = await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx, ids.std], from: TODAY, to: addDays(TODAY, 13), weekdays: FRI_SAT, change: set('6500') }));

      expect(result).toMatchObject({ ok: true, data: { cells: 8 } });
      expect((await prices(ids.dlx)).map(p => p.night)).toEqual(['2026-12-11', '2026-12-12', '2026-12-18', '2026-12-19']);
      expect((await prices(ids.std))[0]).toEqual({ night: '2026-12-11', amount: 6_500_00n, extraAdult: 0n });

      const entries = await db().select().from(auditLog).where(eq(auditLog.action, 'rate_price.set'));

      expect(entries).toHaveLength(1);
      expect(entries[0]!.after).toMatchObject({ weekdays: FRI_SAT, cells: 8 });
    });

    it('overwrites the price but keeps extra charges left empty', async () => {
      await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: TODAY, weekdays: ALL_DAYS, change: set('5000', { extraAdult: '1200' }) }));
      await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: addDays(TODAY, 1), weekdays: ALL_DAYS, change: set('5500.50') }));

      expect(await prices(ids.dlx)).toEqual([
        { night: TODAY, amount: 5_500_50n, extraAdult: 1_200_00n },
        { night: addDays(TODAY, 1), amount: 5_500_50n, extraAdult: 0n },
      ]);
    });

    it('adjusts existing prices by a percentage on masked weekdays, rounding half-up, and skips nights without a price', async () => {
      await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: addDays(TODAY, 6), weekdays: [1, 2, 5], change: set('3333.33') }));
      const result = await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: addDays(TODAY, 6), weekdays: [5, 6], change: { mode: 'adjust', by: { kind: 'percent', percent: '15' } } }));

      expect(result).toMatchObject({ ok: true, data: { cells: 1 } });
      // 3333.33 × 1.15 = 3833.3295 → 3833.33 on Friday only; Monday and Tuesday keep their price
      expect((await prices(ids.dlx)).map(p => [p.night, p.amount])).toEqual([
        ['2026-12-07', 3_333_33n],
        ['2026-12-08', 3_333_33n],
        ['2026-12-11', 3_833_33n],
      ]);
    });

    it('refuses an adjustment that would take a price to 0 or below, naming the nights, and changes nothing', async () => {
      await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: addDays(TODAY, 1), weekdays: ALL_DAYS, change: set('500') }));

      expect(await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: addDays(TODAY, 1), weekdays: ALL_DAYS, change: { mode: 'adjust', by: { kind: 'amount', amount: '-500' } } })))
        .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { adjust: ['not_positive'], nights: [TODAY, addDays(TODAY, 1)] } } });
      expect((await prices(ids.dlx)).map(p => p.amount)).toEqual([500_00n, 500_00n]);
    });

    it('keeps prices on base plans: a derived plan is refused, and the database backs that up', async () => {
      expect(await setPrices(at({ ratePlanId: ids.nref, roomTypeIds: [ids.dlx], from: TODAY, to: TODAY, weekdays: ALL_DAYS, change: set('5000') })))
        .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { ratePlanId: ['derived'] } } });

      const direct = tenantTransaction(db(), { orgId: ORG }, tx => tx.insert(ratePrice).values({
        orgId: ORG,
        propertyId: ids.pokhara,
        ratePlanId: ids.nref,
        roomTypeId: ids.dlx,
        stayDate: TODAY,
        amountMinor: 5_000_00n,
      }));

      expect(await pgCode(direct)).toBe('23514');
    });

    it('refuses past nights, nights beyond the horizon, other orgs\' room types and the front desk', async () => {
      const edit = (extra: object) => setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: TODAY, to: TODAY, weekdays: ALL_DAYS, change: set('5000'), ...extra }));

      expect(await edit({ from: addDays(TODAY, -1) })).toMatchObject({ ok: false, error: { fieldErrors: { from: ['past'] } } });
      expect(await edit({ to: addDays(TODAY, 730) })).toMatchObject({ ok: false, error: { fieldErrors: { to: ['beyond_horizon'] } } });
      expect(await edit({ roomTypeIds: [ids.otherType] })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await edit({ change: set('50.555') })).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['decimals'] } } });

      as('user_fd');

      expect(await edit({})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    });
  });

  describe('restrictions', () => {
    it('sets, replaces and clears restrictions for a scope on masked weekdays', async () => {
      expect(await setRestrictions(at(restriction({ ratePlanId: ids.bar, to: addDays(TODAY, 6), weekdays: FRI_SAT, minLos: 2, cta: true }))))
        .toMatchObject({ ok: true, data: { nights: 2, cleared: false } });

      await setRestrictions(at(restriction({ ratePlanId: ids.bar, from: '2026-12-12', to: '2026-12-12', stopSell: true })));

      const rows = await db().select({ night: rateRestriction.stayDate, minLos: rateRestriction.minLos, cta: rateRestriction.cta, stopSell: rateRestriction.stopSell }).from(rateRestriction).orderBy(asc(rateRestriction.stayDate));

      expect(rows).toEqual([
        { night: '2026-12-11', minLos: 2, cta: true, stopSell: false },
        { night: '2026-12-12', minLos: null, cta: false, stopSell: true },
      ]);

      expect(await setRestrictions(at(restriction({ ratePlanId: ids.bar, to: addDays(TODAY, 6), weekdays: ALL_DAYS }))))
        .toMatchObject({ ok: true, data: { nights: 2, cleared: true } });
      expect(await db().select().from(rateRestriction)).toEqual([]);
    });

    it('refuses a maximum stay below the minimum', async () => {
      expect(await setRestrictions(at(restriction({ minLos: 3, maxLos: 2 })))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  describe('grid', () => {
    it('computes a derived plan\'s prices from its parent and merges every restriction that applies, strictest first', async () => {
      await setPrices(at({ ratePlanId: ids.bar, roomTypeIds: [ids.dlx, ids.std], from: TODAY, to: addDays(TODAY, 1), weekdays: ALL_DAYS, change: set('5000') }));
      // Property-wide minimum 2, BAR's own minimum 3, NREF closed to arrival on DLX
      await setRestrictions(at(restriction({ minLos: 2, maxLos: 10 })));
      await setRestrictions(at(restriction({ ratePlanId: ids.bar, minLos: 3 })));
      await setRestrictions(at(restriction({ ratePlanId: ids.nref, roomTypeId: ids.dlx, cta: true, maxLos: 7 })));

      const nref = await getRateGrid(ctx(), { planId: ids.nref, from: TODAY, nights: 3 });

      expect(nref.plan).toMatchObject({ code: 'NREF', parentCode: 'BAR', adjustment: { kind: 'percent', value: '-10' } });
      expect(nref.types.map(t => t.code)).toEqual(['STD', 'DLX']);

      const dlx = nref.types[1]!.nights;

      expect(dlx[TODAY]).toEqual({ price: '4500.00', base: null, ruleBps: 0, locked: false, extraAdult: '0.00', extraChild: '0.00', restrictions: { minLos: 2, maxLos: 7, cta: true, ctd: false, stopSell: false } });
      expect(nref.types[0]!.nights[TODAY]!.restrictions).toEqual({ minLos: 2, maxLos: 10, cta: false, ctd: false, stopSell: false });
      expect(dlx[addDays(TODAY, 2)]).toEqual({ price: null, base: null, ruleBps: 0, locked: false, extraAdult: null, extraChild: null, restrictions: null });

      const bar = await getRateGrid(ctx(), { from: TODAY, nights: 1 });

      expect(bar.plan!.code).toBe('BAR');
      expect(bar.types[1]!.nights[TODAY]).toMatchObject({ price: '5000.00', restrictions: { minLos: 3, maxLos: 10, cta: false } });
    });
  });
});
