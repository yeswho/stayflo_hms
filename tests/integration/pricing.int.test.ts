import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { deletePricingRule, lockPrices, previewPricingRule, savePricingRule, setPrices, setPricingLimits, setPricingRuleActive } from '@/features/rates/actions';
import { pricingEvaluate, pricingSweep } from '@/features/rates/jobs';
import { getRateGrid } from '@/features/rates/queries';
import { auditLog, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Dynamic pricing rules (Unit 12.3, FR-24.3, ADR-039): occupancy and lead-time rules adjust a base plan's
// prices on top of the price staff set, summed and clamped to the plan's limits; locked nights keep the
// staff price; the hourly job reprices idempotently, auditing and pushing every change.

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
const TODAY = '2026-12-07';
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
type Result = { ok: boolean; data?: any; error?: any };

describe('dynamic pricing (Unit 12.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', std: '', bar: '', nref: '' };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const night = (offset: number) => addDays(TODAY, offset);
  /** Selling price, base and adjustment of a night, as stored. */
  const stored = async (typeId: string, offset: number) => {
    const [row] = await db()
      .select({ amount: ratePrice.amountMinor, base: ratePrice.baseAmountMinor, bps: ratePrice.ruleBps, locked: ratePrice.locked })
      .from(ratePrice)
      .where(and(eq(ratePrice.ratePlanId, ids.bar), eq(ratePrice.roomTypeId, typeId), eq(ratePrice.stayDate, night(offset))));
    return row!;
  };
  const sell = (typeId: string, offset: number, sold: number) =>
    systemTransaction(db(), tx => tx.update(roomTypeInventory).set({ sold }).where(and(eq(roomTypeInventory.roomTypeId, typeId), eq(roomTypeInventory.stayDate, night(offset)))));
  const rule = async (input: object) => {
    const saved = await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'Rule', kind: 'occupancy', min: null, max: null, adjustment: '10', ...input });

    expect(saved.ok).toBe(true);

    return saved.data.id as string;
  };
  const activate = async (id: string) => {
    const done = await call(setPricingRuleActive, { id, active: true });

    expect(done.ok).toBe(true);

    return done.data.repriced as number;
  };
  const evaluate = () => tenantTransaction(db(), { orgId: ORG }, tx => pricingEvaluate({ tx, orgId: ORG, payload: { propertyId: ids.pokhara }, jobId: crypto.randomUUID(), attempt: 1 }));
  const autoAudits = async () => (await db().select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'rate_price.auto')).orderBy(asc(auditLog.at))).map(row => row.after as { cause: string; cells: number });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_rm', displayName: 'RM', clerkRole: 'org:member', clerkMembershipId: 'm_rm', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'x' });
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.pokhara });
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
        { orgId: ORG, propertyId: ids.pokhara, code: 'STD', name: 'Standard', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, sort: 1 },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(t => t.code === 'DLX')!.id;
      ids.std = types.find(t => t.code === 'STD')!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 30 }, (_, i) => [ids.dlx, ids.std].map(typeId => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: typeId, stayDate: night(i), physical: 4 }))).flat());
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = bar!.id;
      const [nref] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'NREF', name: 'Non-refundable', parentId: ids.bar, derivation: 'percent', derivationValue: -1000n, cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.nref = nref!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 30 }, (_, i) => [ids.dlx, ids.std].map(typeId => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: typeId, stayDate: night(i), amountMinor: 10_000_00n }))).flat());
    });
    h.session = { userId: 'user_rm', orgId: ORG, orgRole: 'org:member' };
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('adds matching rules per room type and night, after a preview that changes nothing', async () => {
    // Deluxe is full on night 10; Standard has one room sold
    await sell(ids.dlx, 10, 4);
    await sell(ids.std, 10, 1);
    const busy = await rule({ name: 'Busy', kind: 'occupancy', min: 80, max: null, adjustment: '10' });
    const lastMinute = await rule({ name: 'Last minute', kind: 'lead_time', min: 0, max: 2, adjustment: '-5' });

    // A new rule is off: nothing changes until it is switched on
    expect((await stored(ids.dlx, 10)).amount).toBe(10_000_00n);

    const preview = await previewPricingRule('pokhara', busy, true);

    expect(preview!.rows).toEqual([{ night: night(10), roomType: 'DLX', before: '10000.00', after: '11000.00', afterBps: 1000, occupancy: 100, leadDays: 10 }]);
    expect((await stored(ids.dlx, 10)).amount).toBe(10_000_00n);
    expect(await db().select().from(outbox).where(eq(outbox.topic, 'ari.changed'))).toEqual([]);

    expect(await activate(busy)).toBe(1);
    // Last minute: nights 0, 1, 2 of both types
    expect(await activate(lastMinute)).toBe(6);

    expect(await stored(ids.dlx, 10)).toEqual({ amount: 11_000_00n, base: 10_000_00n, bps: 1000, locked: false });
    expect(await stored(ids.std, 10)).toEqual({ amount: 10_000_00n, base: null, bps: 0, locked: false });
    expect(await stored(ids.std, 2)).toEqual({ amount: 9_500_00n, base: 10_000_00n, bps: -500, locked: false });

    // A full Deluxe tomorrow gets both: +10 % − 5 % = +5 %
    await sell(ids.dlx, 1, 4);
    await evaluate();

    expect(await stored(ids.dlx, 1)).toMatchObject({ amount: 10_500_00n, bps: 500 });

    // The derived plan follows the selling price; the grid shows the base and the adjustment
    const ctx = await requireTenant('pokhara');
    const nref = await getRateGrid(ctx, { planId: ids.nref, from: night(1), nights: 1 });
    const bar = await getRateGrid(ctx, { planId: ids.bar, from: night(1), nights: 1 });

    expect(nref.types.find(t => t.code === 'DLX')!.nights[night(1)]).toMatchObject({ price: '9450.00', base: '9000.00', ruleBps: 500 });
    expect(bar.types.find(t => t.code === 'DLX')!.nights[night(1)]).toMatchObject({ price: '10500.00', base: '10000.00', ruleBps: 500, locked: false });

    // Every automatic change is audited with its nights and pushed to the channel manager
    expect((await autoAudits()).map(a => [a.cause, a.cells])).toEqual([['pricing_rule.activate', 1], ['pricing_rule.activate', 6], ['pricing.evaluate', 1]]);
    expect((await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'ari.changed'))).map(o => (o.payload as { ratePlanId: string }).ratePlanId)).toEqual([ids.bar, ids.bar, ids.bar]);

    // Switching a rule off and deleting one undo what they did
    expect((await call(setPricingRuleActive, { id: busy, active: false })).data.repriced).toBe(2);
    expect((await call(deletePricingRule, { id: lastMinute })).data.repriced).toBe(6);
    expect(await stored(ids.dlx, 10)).toEqual({ amount: 10_000_00n, base: null, bps: 0, locked: false });
    expect(await stored(ids.std, 2)).toEqual({ amount: 10_000_00n, base: null, bps: 0, locked: false });
  });

  it('clamps the summed adjustment to the plan\'s floor and ceiling', async () => {
    await sell(ids.dlx, 5, 4);
    await activate(await rule({ name: 'Full', kind: 'occupancy', min: 90, max: null, adjustment: '40' }));
    await activate(await rule({ name: 'Peak', kind: 'occupancy', min: 75, max: null, adjustment: '30' }));
    await activate(await rule({ name: 'Quiet', kind: 'occupancy', min: null, max: 20, adjustment: '-50' }));

    expect((await stored(ids.dlx, 5)).amount).toBe(17_000_00n);
    expect((await stored(ids.std, 5)).amount).toBe(5_000_00n);

    expect((await call(setPricingLimits, { ratePlanId: ids.bar, floor: '20', ceiling: '25' })).ok).toBe(true);
    expect(await stored(ids.dlx, 5)).toMatchObject({ amount: 12_500_00n, bps: 2500 });
    expect(await stored(ids.std, 5)).toMatchObject({ amount: 8_000_00n, bps: -2000 });
    expect(await db().select({ floor: ratePlan.pricingFloorBps, ceiling: ratePlan.pricingCeilingBps }).from(ratePlan).where(eq(ratePlan.id, ids.bar))).toEqual([{ floor: -2000, ceiling: 2500 }]);

    // A derived plan has no rules or limits of its own: it follows its base plan
    expect(await call(savePricingRule, { id: null, ratePlanId: ids.nref, roomTypeId: null, name: 'x', kind: 'occupancy', min: 50, max: null, adjustment: '5' }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { ratePlanId: ['derived'] } } });
    expect(await call(setPricingLimits, { ratePlanId: ids.bar, floor: '95', ceiling: '' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('keeps a locked night on the staff price, and reprices from the base when staff change it', async () => {
    await activate(await rule({ name: 'Early', kind: 'lead_time', min: 20, max: null, adjustment: '-10' }));

    expect((await stored(ids.dlx, 25)).amount).toBe(9_000_00n);

    // Locked: back to the staff price, and the job leaves it there
    expect((await call(lockPrices, { ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: night(25), to: night(25), weekdays: ALL_DAYS, locked: true })).data).toEqual({ cells: 1, repriced: 0 });
    expect(await stored(ids.dlx, 25)).toEqual({ amount: 10_000_00n, base: null, bps: 0, locked: true });
    expect((await evaluate())).toEqual({ repriced: 0 });
    expect((await stored(ids.dlx, 25)).amount).toBe(10_000_00n);

    // A new staff price on an adjusted night is the new base; the rule applies to it at once
    expect((await call(setPrices, { ratePlanId: ids.bar, roomTypeIds: [ids.std], from: night(25), to: night(25), weekdays: ALL_DAYS, change: { mode: 'set', amount: '12000', extraAdult: '', extraChild: '' } })).data).toEqual({ cells: 1, repriced: 1 });
    expect(await stored(ids.std, 25)).toEqual({ amount: 10_800_00n, base: 12_000_00n, bps: -1000, locked: false });

    // An adjustment by percent works on the base, not the adjusted price
    await call(setPrices, { ratePlanId: ids.bar, roomTypeIds: [ids.std], from: night(25), to: night(25), weekdays: ALL_DAYS, change: { mode: 'adjust', by: { kind: 'percent', percent: '10' } } });

    expect(await stored(ids.std, 25)).toEqual({ amount: 11_880_00n, base: 13_200_00n, bps: -1000, locked: false });

    // Unlocked: the rule prices it again
    await call(lockPrices, { ratePlanId: ids.bar, roomTypeIds: [ids.dlx], from: night(25), to: night(25), weekdays: ALL_DAYS, locked: false });

    expect(await stored(ids.dlx, 25)).toEqual({ amount: 9_000_00n, base: 10_000_00n, bps: -1000, locked: false });
  });

  it('runs hourly and idempotently: the same rules and facts change nothing the second time', async () => {
    const id = await rule({ name: 'Busy', kind: 'occupancy', min: 50, max: null, adjustment: '15' });
    await activate(id);
    await sell(ids.dlx, 3, 2);
    await sell(ids.std, 4, 3);

    expect(await evaluate()).toEqual({ repriced: 2 });
    expect(await evaluate()).toEqual({ repriced: 0 });
    expect((await autoAudits()).map(a => a.cause)).toEqual(['pricing.evaluate']);

    // Rooms freed: the night goes back to its base
    await sell(ids.dlx, 3, 0);

    expect(await evaluate()).toEqual({ repriced: 1 });
    expect(await stored(ids.dlx, 3)).toEqual({ amount: 10_000_00n, base: null, bps: 0, locked: false });

    // The sweep queues one evaluation per property with an active rule, once an hour
    const sweep = () => systemTransaction(db(), tx => pricingSweep({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(await sweep()).toEqual({ properties: 1 });

    await sweep();

    expect(await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'pricing.evaluate'))).toEqual([{ payload: { propertyId: ids.pokhara } }]);
  });

  it('checks a rule\'s bounds and leaves rules to the revenue roles', async () => {
    expect(await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'x', kind: 'occupancy', min: null, max: null, adjustment: '10' }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { min: expect.any(Array) } } });
    expect(await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'x', kind: 'occupancy', min: 120, max: null, adjustment: '10' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { min: expect.any(Array) } } });
    expect(await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'x', kind: 'lead_time', min: 10, max: 5, adjustment: '10' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { max: expect.any(Array) } } });
    expect(await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'x', kind: 'lead_time', min: 10, max: null, adjustment: '-95' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { adjustment: expect.any(Array) } } });

    await systemTransaction(db(), tx => tx.insert(orgMember).values({ orgId: ORG, userId: 'user_fd', displayName: 'FD', clerkRole: 'org:member', clerkMembershipId: 'm_fd', clerkCreatedAt: 0, clerkUpdatedAt: 0 }));
    await systemTransaction(db(), tx => tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' }));
    h.session = { userId: 'user_fd', orgId: ORG, orgRole: 'org:member' };

    expect(await call(savePricingRule, { id: null, ratePlanId: ids.bar, roomTypeId: null, name: 'x', kind: 'lead_time', min: 10, max: null, adjustment: '5' }))
      .toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
