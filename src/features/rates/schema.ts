// Rate tables (ARCHITECTURE §6.3 "Rates", ADR-007). Imported by drizzle-kit through src/models/Schema.ts,
// so only relative or package imports here.
import type { CancellationPolicy } from './policy';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { roomType } from '../inventory/schema';
import { property } from '../tenancy/schema';

/** EP room only, CP with breakfast, MAP breakfast and one meal, AP all meals (the Nepal/India convention). */
export const mealPlanEnum = pgEnum('meal_plan', ['EP', 'CP', 'MAP', 'AP']);

/** How a derived plan's nightly price follows its parent's (FR-4.1). */
export const derivationEnum = pgEnum('rate_derivation', ['none', 'percent', 'amount']);

/**
 * A rate plan at one property (PRD FR-4.1, ADR-007). Base plans (`derivation = 'none'`) hold prices in the
 * rate grid (Unit 1.4). A derived plan follows one base plan by ± basis points or ± minor units, so plans
 * are at most two levels deep and can't form cycles. Never deleted: reservations snapshot their plan.
 */
export const ratePlan = pgTable(
  'rate_plan',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(), // e.g. BAR, CORP
    name: text('name').notNull(),
    parentId: uuid('parent_id'),
    derivation: derivationEnum('derivation').default('none').notNull(),
    // Basis points for 'percent' (-1000 = −10 %), minor units of the property currency for 'amount', 0 for 'none'
    derivationValue: bigint('derivation_value', { mode: 'bigint' }).default(sql`0`).notNull(),
    mealPlan: mealPlanEnum('meal_plan').default('EP').notNull(),
    cancellationPolicy: jsonb('cancellation_policy').$type<CancellationPolicy>().notNull(),
    taxInclusive: boolean('tax_inclusive').default(false).notNull(),
    /** Offered on the hotel's own website (Unit 10.2). Off by default: a hotel chooses what it sells publicly. */
    bookableOnline: boolean('bookable_online').default(false).notNull(),
    /**
     * A negotiated rate (Unit 12.2): sold only to the company accounts linked to it (`rate_plan_account`),
     * through the partner portal or by staff; never on the website.
     */
    isPrivate: boolean('is_private').default(false).notNull(),
    /**
     * Dynamic pricing limits (Unit 12.3): the most a base plan's prices may fall (negative basis points) and
     * rise (positive) under its pricing rules, applied to the sum of the rules that match a night. Null = no limit.
     */
    pricingFloorBps: integer('pricing_floor_bps'),
    pricingCeilingBps: integer('pricing_ceiling_bps'),
    sort: integer('sort').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('rate_plan_property_id_code_unique').on(t.propertyId, t.code),
    unique('rate_plan_org_id_id_unique').on(t.orgId, t.id),
    unique('rate_plan_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    // A parent is a plan of the same property
    foreignKey({
      name: 'rate_plan_parent_fk',
      columns: [t.orgId, t.propertyId, t.parentId],
      foreignColumns: [t.orgId, t.propertyId, t.id],
    }),
    index('rate_plan_parent_id_idx').on(t.parentId),
    check('rate_plan_code_format', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'`),
    check('rate_plan_private_offline', sql`not (${t.isPrivate} and ${t.bookableOnline})`),
    check('rate_plan_pricing_limits', sql`
      (${t.pricingFloorBps} is null or ${t.pricingFloorBps} between -9000 and 0)
      and (${t.pricingCeilingBps} is null or ${t.pricingCeilingBps} between 0 and 10000)`),
    check('rate_plan_not_own_parent', sql`${t.parentId} is distinct from ${t.id}`),
    check('rate_plan_derivation', sql`
      (${t.parentId} is null) = (${t.derivation} = 'none')
      and (${t.derivation} <> 'none' or ${t.derivationValue} = 0)
      and (${t.derivation} <> 'percent' or ${t.derivationValue} between -9999 and 10000)`),
  ],
);

/**
 * Nightly price of a base plan for a room type (FR-4.2, ADR-007), in minor units of the property currency.
 * Derived plans have no rows: their price is computed from the parent's (model.ts derivePrice). A night
 * without a row has no price and can't be sold on that plan. Reservations snapshot amounts (Unit 2.2).
 */
export const ratePrice = pgTable(
  'rate_price',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    ratePlanId: uuid('rate_plan_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    stayDate: date('stay_date').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    // Per extra adult or child beyond the room type's base occupancy
    extraAdultMinor: bigint('extra_adult_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    extraChildMinor: bigint('extra_child_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    /**
     * Dynamic pricing (Unit 12.3, ADR-039). `amount_minor` is always the selling price. When pricing rules
     * adjust a night, `base_amount_minor` keeps the price staff set and `rule_bps` the adjustment applied;
     * otherwise both are empty and `amount_minor` is the staff price. A locked night is never adjusted.
     */
    baseAmountMinor: bigint('base_amount_minor', { mode: 'bigint' }),
    ruleBps: integer('rule_bps').default(0).notNull(),
    locked: boolean('locked').default(false).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    primaryKey({ columns: [t.ratePlanId, t.roomTypeId, t.stayDate] }),
    foreignKey({
      name: 'rate_price_rate_plan_fk',
      columns: [t.orgId, t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id],
    }),
    foreignKey({
      name: 'rate_price_room_type_fk',
      columns: [t.orgId, t.propertyId, t.roomTypeId],
      foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id],
    }),
    index('rate_price_property_date_idx').on(t.propertyId, t.stayDate),
    check('rate_price_amounts', sql`${t.amountMinor} > 0 and ${t.extraAdultMinor} >= 0 and ${t.extraChildMinor} >= 0`),
    check('rate_price_rule', sql`
      (${t.ruleBps} = 0) = (${t.baseAmountMinor} is null)
      and (${t.baseAmountMinor} is null or ${t.baseAmountMinor} > 0)
      and not (${t.locked} and ${t.ruleBps} <> 0)`),
  ],
);

/**
 * Selling restrictions for a night (FR-4.3): minimum and maximum length of stay, closed to arrival (CTA),
 * closed to departure (CTD) and stop-sell. A null plan or room type means "all"; a stay is checked against
 * every row that applies to it, the strictest value winning (model.ts mergeRestrictions).
 */
export const rateRestriction = pgTable(
  'rate_restriction',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    ratePlanId: uuid('rate_plan_id'),
    roomTypeId: uuid('room_type_id'),
    stayDate: date('stay_date').notNull(),
    minLos: integer('min_los'),
    maxLos: integer('max_los'),
    cta: boolean('cta').default(false).notNull(),
    ctd: boolean('ctd').default(false).notNull(),
    stopSell: boolean('stop_sell').default(false).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({
      name: 'rate_restriction_rate_plan_fk',
      columns: [t.orgId, t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id],
    }),
    foreignKey({
      name: 'rate_restriction_room_type_fk',
      columns: [t.orgId, t.propertyId, t.roomTypeId],
      foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id],
    }),
    // One row per scope and night; null plan or type counts as one value ("all")
    unique('rate_restriction_scope_night_unique').on(t.propertyId, t.ratePlanId, t.roomTypeId, t.stayDate).nullsNotDistinct(),
    index('rate_restriction_property_date_idx').on(t.propertyId, t.stayDate),
    check('rate_restriction_los', sql`
      (${t.minLos} is null or ${t.minLos} between 1 and 365)
      and (${t.maxLos} is null or ${t.maxLos} between 1 and 365)
      and (${t.minLos} is null or ${t.maxLos} is null or ${t.minLos} <= ${t.maxLos})`),
    // An empty row means no restriction: it is deleted instead
    check('rate_restriction_not_empty', sql`${t.minLos} is not null or ${t.maxLos} is not null or ${t.cta} or ${t.ctd} or ${t.stopSell}`),
  ],
);

/** What a pricing rule looks at (Unit 12.3): the room type's occupancy that night, or days until it. */
export const pricingRuleKindEnum = pgEnum('pricing_rule_kind', ['occupancy', 'lead_time']);

/**
 * A dynamic pricing rule of a base plan (Unit 12.3, FR-24.3, ADR-039). When a night matches it, its
 * adjustment (basis points) is added to the others that match; the plan's limits clamp the sum.
 * Occupancy is `[min, max)` in basis points of the room type's rooms to sell; lead time `[min, max]` days
 * before the night. A null bound is open. A rule starts inactive, so it can be previewed first.
 */
export const pricingRule = pgTable(
  'pricing_rule',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    ratePlanId: uuid('rate_plan_id').notNull(),
    // Null: every room type of the plan
    roomTypeId: uuid('room_type_id'),
    name: text('name').notNull(),
    kind: pricingRuleKindEnum('kind').notNull(),
    minValue: integer('min_value'),
    maxValue: integer('max_value'),
    adjustmentBps: integer('adjustment_bps').notNull(),
    isActive: boolean('is_active').default(false).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    unique('pricing_rule_org_id_id_unique').on(t.orgId, t.id),
    foreignKey({
      name: 'pricing_rule_rate_plan_fk',
      columns: [t.orgId, t.propertyId, t.ratePlanId],
      foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id],
    }),
    foreignKey({
      name: 'pricing_rule_room_type_fk',
      columns: [t.orgId, t.propertyId, t.roomTypeId],
      foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id],
    }),
    index('pricing_rule_plan_idx').on(t.ratePlanId),
    check('pricing_rule_name', sql`length(${t.name}) between 1 and 80`),
    check('pricing_rule_bounds', sql`
      (${t.minValue} is not null or ${t.maxValue} is not null)
      and (${t.minValue} is null or ${t.maxValue} is null or ${t.minValue} <= ${t.maxValue})
      and (${t.kind} <> 'occupancy' or (coalesce(${t.minValue}, 0) between 0 and 10000 and coalesce(${t.maxValue}, 0) between 0 and 10000))
      and (${t.kind} <> 'lead_time' or (coalesce(${t.minValue}, 0) between 0 and 730 and coalesce(${t.maxValue}, 0) between 0 and 730))`),
    check('pricing_rule_adjustment', sql`${t.adjustmentBps} between -9000 and 10000 and ${t.adjustmentBps} <> 0`),
  ],
);
