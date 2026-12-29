import type { SetPricesData, SetRestrictionsData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { roomType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toMinor } from '@/utils/money';
import { isRestricted, percentToBps } from '../model';
import { ratePlan } from '../schema';
import { repriceIn } from './pricing';
import 'server-only';

// The rate grid (PRD FR-4.2, FR-4.3, ADR-007): nightly prices of base plans and selling restrictions,
// edited over an inclusive night range filtered by weekday. Each edit is one batched statement.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

const uuids = (ids: readonly string[]) => sql`array[${sql.join(ids.map(id => sql`${id}::uuid`), sql`, `)}]`;
const ints = (values: readonly number[]) => sql`array[${sql.join(values.map(v => sql`${v}::int`), sql`, `)}]::int[]`;

/** Nights `from` … `to` whose weekday is in the mask, as a SQL row source `nights(night)`. */
const nightsCte = (input: { from: string; to: string; weekdays: number[] }) => sql`
  nights as (
    select d::date as night from generate_series(${input.from}::date, ${input.to}::date, interval '1 day') d
    where extract(dow from d)::int = any(${ints(input.weekdays)})
  )`;

/** Past nights can't change; inventory (and so selling) ends at the horizon. */
function assertRange(ctx: TenantContext, input: { from: string; to: string }) {
  if (input.from < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Past nights can\'t be changed.', { fieldErrors: { from: ['past'] } });
  }
  const last = horizonEnd(ctx.businessDate);
  if (input.to > last) {
    throw new DomainError('VALIDATION_ERROR', `Rates are kept until ${last}.`, { fieldErrors: { to: ['beyond_horizon'], horizon: [last] } });
  }
}

async function plan(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [row] = await tx
    .select({ id: ratePlan.id, code: ratePlan.code, parentId: ratePlan.parentId, isActive: ratePlan.isActive })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.id, id)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This rate plan does not exist at this property.');
  }
  return row;
}

async function assertRoomTypes(ctx: TenantContext, tx: DbExecutor, ids: string[]) {
  const found = await tx
    .select({ id: roomType.id, isActive: roomType.isActive })
    .from(roomType)
    .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), inArray(roomType.id, ids)));
  if (found.length !== new Set(ids).size) {
    throw new DomainError('NOT_FOUND', 'A room type does not exist at this property.');
  }
  if (found.some(type => !type.isActive)) {
    throw new DomainError('CONFLICT', 'A room type is inactive. Reactivate it first.', { fieldErrors: { roomTypeIds: ['inactive'] } });
  }
}

const decimals = (field: string, currency: string) =>
  new DomainError('VALIDATION_ERROR', `Use at most the decimals of ${currency}.`, { fieldErrors: { [field]: ['decimals'] } });

function minor(amount: string, currency: string, field: string) {
  try {
    return toMinor(amount.replace(/^\+/, ''), currency);
  } catch {
    throw decimals(field, currency);
  }
}

/**
 * Sets or adjusts the nightly price of a base plan for some room types over a range of nights (FR-4.2).
 * Set writes every matching night (creating missing prices); adjust changes only nights that have a price,
 * and is refused if any price would drop to 0 or below. Returns how many nights × room types changed.
 */
export async function setPrices(ctx: TenantContext, tx: DbExecutor, input: SetPricesData, audit: Audit) {
  const target = await plan(ctx, tx, input.ratePlanId);
  if (target.parentId) {
    throw new DomainError('CONFLICT', 'This plan follows another plan; change the base plan\'s prices instead.', { fieldErrors: { ratePlanId: ['derived'] } });
  }
  if (!target.isActive) {
    throw new DomainError('CONFLICT', 'This rate plan is inactive. Reactivate it first.', { fieldErrors: { ratePlanId: ['inactive'] } });
  }
  assertRange(ctx, input);
  const typeIds = [...new Set(input.roomTypeIds)];
  await assertRoomTypes(ctx, tx, typeIds);

  const scope = sql`p.org_id = ${ctx.orgId} and p.rate_plan_id = ${target.id}::uuid and p.room_type_id = any(${uuids(typeIds)})`;
  let changed: number;
  const { change } = input;

  if (change.mode === 'set') {
    const amount = minor(change.amount, ctx.currency, 'amount');
    const extraAdult = change.extraAdult === '' ? null : minor(change.extraAdult, ctx.currency, 'extraAdult');
    const extraChild = change.extraChild === '' ? null : minor(change.extraChild, ctx.currency, 'extraChild');
    // Empty extra charges keep what a night already has (0 for a new night)
    const keepOr = (value: bigint | null, column: string) => (value === null
      ? sql.raw(`rate_price.${column}`)
      : sql`${value.toString()}::bigint`);
    const result = await tx.execute(sql`
      with ${nightsCte(input)},
      written as (
        insert into rate_price (org_id, property_id, rate_plan_id, room_type_id, stay_date, amount_minor, extra_adult_minor, extra_child_minor)
        select ${ctx.orgId}, ${ctx.propertyId}::uuid, ${target.id}::uuid, type_id, night,
          ${amount.toString()}::bigint, ${(extraAdult ?? 0n).toString()}::bigint, ${(extraChild ?? 0n).toString()}::bigint
        from nights cross join unnest(${uuids(typeIds)}) as type_id
        on conflict (rate_plan_id, room_type_id, stay_date) do update set
          amount_minor = excluded.amount_minor,
          -- The price set is the new base; the plan's rules apply to it below (Unit 12.3)
          base_amount_minor = null,
          rule_bps = 0,
          extra_adult_minor = ${keepOr(extraAdult, 'extra_adult_minor')},
          extra_child_minor = ${keepOr(extraChild, 'extra_child_minor')},
          updated_at = now()
        returning 1
      )
      select count(*)::int as n from written`);
    changed = rowsOf<{ n: number }>(result)[0]!.n;
  } else {
    const delta = change.by.kind === 'percent'
      // Rounded half away from zero to the minor unit, like percentOf() in utils/money
      ? sql`round(coalesce(p.base_amount_minor, p.amount_minor)::numeric * ${percentToBps(change.by.percent)} / 10000)::bigint`
      : sql`${minor(change.by.amount, ctx.currency, 'adjustAmount').toString()}::bigint`;
    const matching = sql`${scope} and p.stay_date in (select night from nights)`;

    const tooLow = await tx.execute(sql`
      with ${nightsCte(input)}
      select distinct p.stay_date::text as night from rate_price p
      where ${matching} and coalesce(p.base_amount_minor, p.amount_minor) + ${delta} <= 0
      order by night limit 5`);
    const nights = rowsOf<{ night: string }>(tooLow).map(row => row.night);
    if (nights.length > 0) {
      throw new DomainError('VALIDATION_ERROR', `Prices would drop to 0 or below on ${nights.join(', ')}.`, {
        fieldErrors: { adjust: ['not_positive'], nights },
      });
    }
    const result = await tx.execute(sql`
      with ${nightsCte(input)},
      written as (
        update rate_price p set amount_minor = coalesce(p.base_amount_minor, p.amount_minor) + ${delta}, base_amount_minor = null, rule_bps = 0, updated_at = now()
        where ${matching}
        returning 1
      )
      select count(*)::int as n from written`);
    changed = rowsOf<{ n: number }>(result)[0]!.n;
  }

  // Bulk edits audit the change itself, not every previous price (one entry per edit)
  // The channel push follows prices (Unit 9.3); derived plans of this one are marked with it
  await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, ratePlanId: input.ratePlanId, ...(typeIds.length === 1 && { roomTypeId: typeIds[0] }), from: input.from, to: input.to });
  await audit({
    action: change.mode === 'set' ? 'rate_price.set' : 'rate_price.adjusted',
    entityType: 'rate_plan',
    entityId: target.id,
    after: { roomTypeIds: typeIds, from: input.from, to: input.to, weekdays: input.weekdays, change, cells: changed },
  });
  // Staff change the base price; the plan's pricing rules (Unit 12.3) price the nights from it again now
  const repriced = await repriceIn(ctx, tx, audit, change.mode === 'set' ? 'rate_price.set' : 'rate_price.adjusted', { ratePlanIds: [target.id], from: input.from, to: input.to });
  return { cells: changed, repriced };
}

/**
 * Sets the restrictions for a scope (a plan or all plans, a room type or all types) over a range of
 * nights (FR-4.3), replacing what each night had for that scope. With nothing set it clears them.
 */
export async function setRestrictions(ctx: TenantContext, tx: DbExecutor, input: SetRestrictionsData, audit: Audit) {
  if (input.ratePlanId) {
    await plan(ctx, tx, input.ratePlanId);
  }
  if (input.roomTypeId) {
    await assertRoomTypes(ctx, tx, [input.roomTypeId]);
  }
  assertRange(ctx, input);

  const planId = input.ratePlanId ? sql`${input.ratePlanId}::uuid` : sql`null::uuid`;
  const typeId = input.roomTypeId ? sql`${input.roomTypeId}::uuid` : sql`null::uuid`;
  const clear = !isRestricted(input);
  let result;

  if (clear) {
    result = await tx.execute(sql`
      with ${nightsCte(input)},
      written as (
        delete from rate_restriction r
        where r.org_id = ${ctx.orgId} and r.property_id = ${ctx.propertyId}::uuid
          and r.rate_plan_id is not distinct from ${planId} and r.room_type_id is not distinct from ${typeId}
          and r.stay_date in (select night from nights)
        returning 1
      )
      select count(*)::int as n from written`);
  } else {
    result = await tx.execute(sql`
      with ${nightsCte(input)},
      written as (
        insert into rate_restriction (org_id, property_id, rate_plan_id, room_type_id, stay_date, min_los, max_los, cta, ctd, stop_sell)
        select ${ctx.orgId}, ${ctx.propertyId}::uuid, ${planId}, ${typeId}, night,
          ${input.minLos}::int, ${input.maxLos}::int, ${input.cta}, ${input.ctd}, ${input.stopSell}
        from nights
        on conflict on constraint rate_restriction_scope_night_unique do update set
          min_los = excluded.min_los, max_los = excluded.max_los, cta = excluded.cta, ctd = excluded.ctd,
          stop_sell = excluded.stop_sell, updated_at = now()
        returning 1
      )
      select count(*)::int as n from written`);
  }
  const nights = rowsOf<{ n: number }>(result)[0]!.n;

  await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, ...(input.ratePlanId && { ratePlanId: input.ratePlanId }), ...(input.roomTypeId && { roomTypeId: input.roomTypeId }), from: input.from, to: input.to });
  await audit({
    action: clear ? 'rate_restriction.cleared' : 'rate_restriction.set',
    entityType: 'property',
    entityId: ctx.propertyId,
    after: { ...input, nights },
  });
  return { nights, cleared: clear };
}
