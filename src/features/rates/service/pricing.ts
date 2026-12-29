import type { LockPricesData, SavePricingRuleData } from '../model';
import type { PricingLimits, PricingRuleSpec } from '../pricing';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { roomType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { percentToBps } from '../model';
import { adjustedPrice, adjustmentFor, occupancyBps } from '../pricing';
import { pricingRule, ratePlan } from '../schema';
import 'server-only';

// Dynamic pricing (Unit 12.3, FR-24.3, ADR-039): rules by occupancy and lead time adjust a base plan's
// nightly prices on top of the price staff set. Evaluation reads every unlocked night from the business date
// to the horizon, computes its price from the base, and writes only what changed: idempotent, so the hourly
// job, a rule change and a price edit all call the same function. Each change is audited and pushed (ARI).

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string; businessDate: string };

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** A price the rules changed (or would change, in a preview). Money as minor units. */
export type PriceChange = {
  ratePlanId: string;
  roomTypeId: string;
  night: string;
  beforeMinor: bigint;
  afterMinor: bigint;
  baseMinor: bigint;
  beforeBps: number;
  afterBps: number;
  occupancyBps: number;
  leadDays: number;
};

type StoredNight = {
  plan: string;
  type: string;
  night: string;
  amount: string;
  base: string | null;
  bps: number;
  locked: boolean;
  physical: number;
  out_of_order: number;
  sold: number;
};

const uuidArray = (values: string[]) => sql`array[${sql.join(values.map(v => sql`${v}`), sql`, `)}]::uuid[]`;
const typedArray = (values: Array<string | number | null>, type: 'date' | 'bigint' | 'int' | 'boolean') =>
  sql`array[${sql.join(values.map(v => sql`${v}`), sql`, `)}]::${sql.raw(type)}[]`;

/**
 * Evaluates the pricing rules of base plans over nights `from` … `to` (default: the business date to the
 * horizon). With `apply`, writes the new prices; otherwise only returns them (the preview). `withRules` adds
 * inactive rules to the evaluation, `withoutRules` leaves active ones out (what a change would do).
 * A night written meanwhile by someone else is skipped (the next evaluation takes it).
 */
async function evaluatePricing(tx: DbExecutor, scope: Scope, options: {
  ratePlanIds?: string[];
  from?: string;
  to?: string;
  withRules?: string[];
  withoutRules?: string[];
  apply: boolean;
}): Promise<PriceChange[]> {
  const from = options.from && options.from > scope.businessDate ? options.from : scope.businessDate;
  const to = options.to && options.to < horizonEnd(scope.businessDate) ? options.to : horizonEnd(scope.businessDate);
  if (to < from) {
    return [];
  }
  const plans = await tx
    .select({ id: ratePlan.id, floorBps: ratePlan.pricingFloorBps, ceilingBps: ratePlan.pricingCeilingBps })
    .from(ratePlan)
    .where(and(
      eq(ratePlan.orgId, scope.orgId),
      eq(ratePlan.propertyId, scope.propertyId),
      isNull(ratePlan.parentId),
      ...(options.ratePlanIds ? [inArray(ratePlan.id, options.ratePlanIds.length > 0 ? options.ratePlanIds : ['00000000-0000-0000-0000-000000000000'])] : []),
    ));
  if (plans.length === 0) {
    return [];
  }
  const ruleRows = await tx
    .select({ id: pricingRule.id, ratePlanId: pricingRule.ratePlanId, roomTypeId: pricingRule.roomTypeId, kind: pricingRule.kind, minValue: pricingRule.minValue, maxValue: pricingRule.maxValue, adjustmentBps: pricingRule.adjustmentBps, isActive: pricingRule.isActive })
    .from(pricingRule)
    .where(and(eq(pricingRule.orgId, scope.orgId), eq(pricingRule.propertyId, scope.propertyId), inArray(pricingRule.ratePlanId, plans.map(p => p.id))));
  const counted = (rule: (typeof ruleRows)[number]) =>
    (rule.isActive || (options.withRules ?? []).includes(rule.id)) && !(options.withoutRules ?? []).includes(rule.id);
  const rulesOf = new Map<string, PricingRuleSpec[]>(plans.map(p => [p.id, ruleRows.filter(r => r.ratePlanId === p.id && counted(r))]));
  const limitsOf = new Map<string, PricingLimits>(plans.map(p => [p.id, { floorBps: p.floorBps, ceilingBps: p.ceilingBps }]));

  const stored = rowsOf<StoredNight>(await tx.execute(sql`
    select p.rate_plan_id as plan, p.room_type_id as type, p.stay_date::text as night, p.amount_minor::text as amount,
      p.base_amount_minor::text as base, p.rule_bps as bps, p.locked,
      coalesce(i.physical, 0) as physical, coalesce(i.out_of_order, 0) as out_of_order, coalesce(i.sold, 0) as sold
    from rate_price p
    left join room_type_inventory i on i.org_id = p.org_id and i.property_id = p.property_id and i.room_type_id = p.room_type_id and i.stay_date = p.stay_date
    where p.org_id = ${scope.orgId} and p.property_id = ${scope.propertyId}::uuid
      and p.rate_plan_id = any(${uuidArray(plans.map(p => p.id))})
      and p.stay_date between ${from}::date and ${to}::date
    order by p.rate_plan_id, p.room_type_id, p.stay_date`));

  const changes: PriceChange[] = [];
  for (const row of stored) {
    const amount = BigInt(row.amount);
    const base = row.base === null ? amount : BigInt(row.base);
    const facts = { roomTypeId: row.type, occupancyBps: occupancyBps({ physical: row.physical, outOfOrder: row.out_of_order, sold: row.sold }), leadDays: daysBetween(scope.businessDate, row.night) };
    const bps = row.locked ? 0 : adjustmentFor(rulesOf.get(row.plan)!, facts, limitsOf.get(row.plan)!);
    const next = bps === 0 ? base : adjustedPrice(base, bps);
    if (next !== amount || bps !== row.bps) {
      changes.push({ ratePlanId: row.plan, night: row.night, beforeMinor: amount, afterMinor: next, baseMinor: base, beforeBps: row.bps, afterBps: bps, ...facts });
    }
  }
  if (!options.apply || changes.length === 0) {
    return changes;
  }

  // Written only where the night is still as read: a concurrent price edit wins, and is evaluated itself
  const applied = new Set<string>();
  for (let i = 0; i < changes.length; i += 1000) {
    const chunk = changes.slice(i, i + 1000);
    const written = rowsOf<{ plan: string; type: string; night: string }>(await tx.execute(sql`
      update rate_price p set
        amount_minor = v.amount,
        base_amount_minor = case when v.bps = 0 then null else v.base end,
        rule_bps = v.bps,
        updated_at = now()
      from unnest(
        ${uuidArray(chunk.map(c => c.ratePlanId))}, ${uuidArray(chunk.map(c => c.roomTypeId))}, ${typedArray(chunk.map(c => c.night), 'date')},
        ${typedArray(chunk.map(c => c.afterMinor.toString()), 'bigint')}, ${typedArray(chunk.map(c => c.baseMinor.toString()), 'bigint')}, ${typedArray(chunk.map(c => c.afterBps), 'int')},
        ${typedArray(chunk.map(c => c.beforeMinor.toString()), 'bigint')}, ${typedArray(chunk.map(c => c.beforeBps), 'int')}
      ) as v(plan, type, night, amount, base, bps, old_amount, old_bps)
      where p.org_id = ${scope.orgId} and p.rate_plan_id = v.plan and p.room_type_id = v.type and p.stay_date = v.night
        and p.amount_minor = v.old_amount and p.rule_bps = v.old_bps and (v.bps = 0 or not p.locked)
      returning p.rate_plan_id as plan, p.room_type_id as type, p.stay_date::text as night`));
    for (const row of written) {
      applied.add(`${row.plan}|${row.type}|${row.night}`);
    }
  }
  return changes.filter(c => applied.has(`${c.ratePlanId}|${c.roomTypeId}|${c.night}`));
}

/**
 * Audits applied changes, one entry per plan with every night it changed, and pushes them to the channel
 * manager (ARI). `cause` says why they were evaluated: the hourly job, a rule, a price edit.
 */
async function recordPriceChanges(tx: DbExecutor, propertyId: string, changes: PriceChange[], audit: Audit, cause: string) {
  const byPlan = Map.groupBy(changes, change => change.ratePlanId);
  for (const [ratePlanId, planChanges] of byPlan) {
    const nights = planChanges.map(c => c.night).sort();
    await emit(tx, 'ari.changed', { propertyId, ratePlanId, from: nights[0]!, to: nights.at(-1)! });
    await audit({
      action: 'rate_price.auto',
      entityType: 'rate_plan',
      entityId: ratePlanId,
      after: {
        cause,
        cells: planChanges.length,
        changes: planChanges.map(c => ({ roomTypeId: c.roomTypeId, night: c.night, from: c.beforeMinor.toString(), to: c.afterMinor.toString(), bps: c.afterBps, occupancyBps: c.occupancyBps, leadDays: c.leadDays })),
      },
    });
  }
}

/** Evaluates and records in one step, inside the caller's transaction. Returns how many nights changed. */
export async function repriceIn(ctx: TenantContext, tx: DbExecutor, audit: Audit, cause: string, options: { ratePlanIds?: string[]; from?: string; to?: string } = {}) {
  const changes = await evaluatePricing(tx, ctx, { ...options, apply: true });
  await recordPriceChanges(tx, ctx.propertyId, changes, audit, cause);
  return changes.length;
}

async function basePlan(ctx: TenantContext, tx: DbExecutor, id: string, field = 'ratePlanId') {
  const [row] = await tx
    .select({ id: ratePlan.id, code: ratePlan.code, parentId: ratePlan.parentId, isActive: ratePlan.isActive, floorBps: ratePlan.pricingFloorBps, ceilingBps: ratePlan.pricingCeilingBps })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This rate plan does not exist at this property.');
  }
  if (row.parentId) {
    throw new DomainError('CONFLICT', 'This plan follows another plan; set rules on the base plan, and this one follows it.', { fieldErrors: { [field]: ['derived'] } });
  }
  return row;
}

async function ruleOf(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [row] = await tx
    .select()
    .from(pricingRule)
    .where(and(eq(pricingRule.orgId, ctx.orgId), eq(pricingRule.propertyId, ctx.propertyId), eq(pricingRule.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This pricing rule does not exist at this property.');
  }
  return row;
}

const snapshot = (rule: typeof pricingRule.$inferSelect) => ({
  name: rule.name,
  ratePlanId: rule.ratePlanId,
  roomTypeId: rule.roomTypeId,
  kind: rule.kind,
  minValue: rule.minValue,
  maxValue: rule.maxValue,
  adjustmentBps: rule.adjustmentBps,
  isActive: rule.isActive,
});

/**
 * Creates or changes a pricing rule. A new rule is inactive (preview it, then activate it); changing an
 * active rule reprices its plan at once.
 */
export async function savePricingRule(ctx: TenantContext, tx: DbExecutor, input: SavePricingRuleData, audit: Audit) {
  await basePlan(ctx, tx, input.ratePlanId);
  if (input.roomTypeId) {
    const [type] = await tx
      .select({ id: roomType.id })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.id, input.roomTypeId)));
    if (!type) {
      throw new DomainError('NOT_FOUND', 'This room type does not exist at this property.');
    }
  }
  // Occupancy is entered in whole percent and stored in basis points
  const scale = input.kind === 'occupancy' ? 100 : 1;
  const values = {
    ratePlanId: input.ratePlanId,
    roomTypeId: input.roomTypeId,
    name: input.name,
    kind: input.kind,
    minValue: input.min === null ? null : input.min * scale,
    maxValue: input.max === null ? null : input.max * scale,
    adjustmentBps: percentToBps(input.adjustment),
  };

  if (input.id === null) {
    const [created] = await tx
      .insert(pricingRule)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values, createdBy: ctx.userId })
      .returning();
    await audit({ action: 'pricing_rule.create', entityType: 'pricing_rule', entityId: created!.id, after: snapshot(created!) });
    return { id: created!.id, repriced: 0 };
  }

  const before = await ruleOf(ctx, tx, input.id);
  const [after] = await tx.update(pricingRule).set(values).where(eq(pricingRule.id, before.id)).returning();
  await audit({ action: 'pricing_rule.update', entityType: 'pricing_rule', entityId: before.id, before: snapshot(before), after: snapshot(after!) });
  const repriced = before.isActive ? await repriceIn(ctx, tx, audit, 'pricing_rule.update', { ratePlanIds: [...new Set([before.ratePlanId, after!.ratePlanId])] }) : 0;
  return { id: before.id, repriced };
}

/** Switches a rule on or off; its plan is repriced at once. */
export async function setPricingRuleActive(ctx: TenantContext, tx: DbExecutor, input: { id: string; active: boolean }, audit: Audit) {
  const rule = await ruleOf(ctx, tx, input.id);
  if (rule.isActive === input.active) {
    return { id: rule.id, repriced: 0 };
  }
  await basePlan(ctx, tx, rule.ratePlanId);
  await tx.update(pricingRule).set({ isActive: input.active }).where(eq(pricingRule.id, rule.id));
  await audit({ action: input.active ? 'pricing_rule.activate' : 'pricing_rule.deactivate', entityType: 'pricing_rule', entityId: rule.id, before: { isActive: rule.isActive }, after: { isActive: input.active } });
  const repriced = await repriceIn(ctx, tx, audit, input.active ? 'pricing_rule.activate' : 'pricing_rule.deactivate', { ratePlanIds: [rule.ratePlanId] });
  return { id: rule.id, repriced };
}

/** Deletes a rule; an active one's adjustments are undone at once. */
export async function deletePricingRule(ctx: TenantContext, tx: DbExecutor, input: { id: string }, audit: Audit) {
  const rule = await ruleOf(ctx, tx, input.id);
  await tx.delete(pricingRule).where(eq(pricingRule.id, rule.id));
  await audit({ action: 'pricing_rule.delete', entityType: 'pricing_rule', entityId: rule.id, before: snapshot(rule) });
  const repriced = rule.isActive ? await repriceIn(ctx, tx, audit, 'pricing_rule.delete', { ratePlanIds: [rule.ratePlanId] }) : 0;
  return { id: rule.id, repriced };
}

/** Sets how far a base plan's prices may fall and rise under its rules, and reprices it. */
export async function setPricingLimits(ctx: TenantContext, tx: DbExecutor, input: { ratePlanId: string; floor: string; ceiling: string }, audit: Audit) {
  const plan = await basePlan(ctx, tx, input.ratePlanId);
  // Entered as how far prices may fall; stored negative (0, not −0, for no fall at all)
  const floorBps = input.floor === '' ? null : 0 - percentToBps(input.floor) || 0;
  const ceilingBps = input.ceiling === '' ? null : percentToBps(input.ceiling);
  await tx.update(ratePlan).set({ pricingFloorBps: floorBps, pricingCeilingBps: ceilingBps }).where(eq(ratePlan.id, plan.id));
  await audit({ action: 'rate_plan.pricing_limits', entityType: 'rate_plan', entityId: plan.id, before: { floorBps: plan.floorBps, ceilingBps: plan.ceilingBps }, after: { floorBps, ceilingBps } });
  const repriced = await repriceIn(ctx, tx, audit, 'rate_plan.pricing_limits', { ratePlanIds: [plan.id] });
  return { id: plan.id, repriced };
}

/**
 * Locks or unlocks a base plan's nights for some room types (Unit 12.3). Locking puts each night back on the
 * price staff set and keeps rules off it; unlocking lets the rules price it again at once.
 */
export async function lockPrices(ctx: TenantContext, tx: DbExecutor, input: LockPricesData, audit: Audit) {
  const plan = await basePlan(ctx, tx, input.ratePlanId);
  if (input.from < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Past nights can\'t be changed.', { fieldErrors: { from: ['past'] } });
  }
  const typeIds = [...new Set(input.roomTypeIds)];
  const written = rowsOf<{ night: string }>(await tx.execute(sql`
    update rate_price p set
      locked = ${input.locked},
      amount_minor = case when ${input.locked} then coalesce(p.base_amount_minor, p.amount_minor) else p.amount_minor end,
      base_amount_minor = case when ${input.locked} then null else p.base_amount_minor end,
      rule_bps = case when ${input.locked} then 0 else p.rule_bps end,
      updated_at = now()
    where p.org_id = ${ctx.orgId} and p.rate_plan_id = ${plan.id}::uuid and p.room_type_id = any(${uuidArray(typeIds)})
      and p.stay_date between ${input.from}::date and ${input.to}::date
      and extract(dow from p.stay_date)::int = any(${typedArray(input.weekdays, 'int')})
      and p.locked <> ${input.locked}
    returning p.stay_date::text as night`));
  if (written.length > 0) {
    await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, ratePlanId: plan.id, ...(typeIds.length === 1 && { roomTypeId: typeIds[0] }), from: input.from, to: input.to });
  }
  await audit({ action: input.locked ? 'rate_price.lock' : 'rate_price.unlock', entityType: 'rate_plan', entityId: plan.id, after: { roomTypeIds: typeIds, from: input.from, to: input.to, weekdays: input.weekdays, cells: written.length } });
  const repriced = input.locked ? 0 : await repriceIn(ctx, tx, audit, 'rate_price.unlock', { ratePlanIds: [plan.id], from: input.from, to: input.to });
  return { cells: written.length, repriced };
}

/** The rules of the property's base plans, for the rules page. */
export function pricingRulesIn(tx: DbExecutor, scope: { orgId: string; propertyId: string }) {
  return tx
    .select({ id: pricingRule.id, ratePlanId: pricingRule.ratePlanId, roomTypeId: pricingRule.roomTypeId, name: pricingRule.name, kind: pricingRule.kind, minValue: pricingRule.minValue, maxValue: pricingRule.maxValue, adjustmentBps: pricingRule.adjustmentBps, isActive: pricingRule.isActive, updatedAt: pricingRule.updatedAt })
    .from(pricingRule)
    .where(and(eq(pricingRule.orgId, scope.orgId), eq(pricingRule.propertyId, scope.propertyId)))
    .orderBy(asc(pricingRule.kind), asc(pricingRule.minValue), asc(pricingRule.name));
}

/** How many nights a preview looks ahead by default. */
export const PREVIEW_NIGHTS = 60;

/** What switching a rule on (or off) would change over the next nights, without writing anything. */
export async function previewRule(tx: DbExecutor, scope: Scope, ruleId: string, active: boolean, nights = PREVIEW_NIGHTS) {
  const [rule] = await tx
    .select({ id: pricingRule.id, ratePlanId: pricingRule.ratePlanId })
    .from(pricingRule)
    .where(and(eq(pricingRule.orgId, scope.orgId), eq(pricingRule.propertyId, scope.propertyId), eq(pricingRule.id, ruleId)));
  if (!rule) {
    return null;
  }
  return evaluatePricing(tx, scope, {
    ratePlanIds: [rule.ratePlanId],
    to: addDays(scope.businessDate, nights - 1),
    ...(active ? { withRules: [rule.id] } : { withoutRules: [rule.id] }),
    apply: false,
  });
}
