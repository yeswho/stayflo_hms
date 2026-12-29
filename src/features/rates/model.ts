import * as z from 'zod';
import { daysBetween } from '@/utils/BusinessDate';
import { percentOf, percentToBps, toMinor } from '@/utils/money';
import { CancellationPolicySchema } from './policy';

export { bpsToPercent, percentToBps } from '@/utils/money';

// Rate plans (PRD FR-4.1, ADR-007). Codes follow the room type rules (stored uppercase). Amounts enter as
// decimal strings in the property currency and are stored as minor units; percentages as basis points.

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{0,9}$/;
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

export const MEAL_PLANS = ['EP', 'CP', 'MAP', 'AP'] as const;

/** A signed percentage with at most two decimals, above −100 % and at most +100 %: `"-10"`, `"12.5"`. */
const PERCENT = /^[-+]?\d{1,3}(?:\.\d{1,2})?$/;
/** A signed amount with at most the currency's decimals (checked when converted): `"-500"`, `"250.50"`. */
const AMOUNT = /^[-+]?\d{1,9}(?:\.\d{1,3})?$/;

/** A signed percentage change, not 0, above −100 % and at most +100 % (FR-4.1, FR-4.2). */
const percentChange = z.string().trim().regex(PERCENT).refine((value) => {
  const bps = percentToBps(value);
  return bps > -10_000 && bps <= 10_000 && bps !== 0;
}, 'Between -99.99 and 100, not 0');
/** A signed amount change, not 0. */
const amountChange = z.string().trim().regex(AMOUNT).refine(value => !/^[-+]?0+(?:\.0+)?$/.test(value), 'Not 0');

const pricing = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('base') }),
  z.object({ kind: z.literal('percent'), parentId: z.uuid(), percent: percentChange }),
  z.object({ kind: z.literal('amount'), parentId: z.uuid(), amount: amountChange }),
]);

/** The fee after the free period, as entered (a fixed amount as a decimal string). */
const feeInput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('first_night') }),
  z.object({ type: z.literal('full_stay') }),
  z.object({ type: z.literal('percent'), percent: z.string().trim().regex(/^\d{1,3}(?:\.\d{1,2})?$/).refine((value) => {
    const bps = percentToBps(value);
    return bps >= 1 && bps <= 10_000;
  }, '0.01 to 100') }),
  z.object({ type: z.literal('amount'), amount: z.string().trim().regex(/^\d{1,9}(?:\.\d{1,3})?$/).refine(value => !/^0+(?:\.0+)?$/.test(value), 'Not 0') }),
]);

const policyInput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('non_refundable') }),
  z.object({
    type: z.literal('free_until'),
    before: z.object({ value: z.number().int().min(1).max(365), unit: z.enum(['days', 'hours']) }),
    fee: feeInput,
  }),
]);
export type CancellationPolicyInput = z.infer<typeof policyInput>;

const planFields = {
  code: z.preprocess(upper, z.string().regex(CODE_PATTERN, 'Use 1–10 letters, digits or hyphens')),
  name: z.string().trim().min(1).max(80),
  mealPlan: z.enum(MEAL_PLANS),
  taxInclusive: z.boolean(),
  /** Offered on the hotel's website (Unit 10.2). */
  bookableOnline: z.boolean().default(false),
  /** A negotiated rate, sold only to the company accounts linked to it (Unit 12.2). Never on the website. */
  isPrivate: z.boolean().default(false),
  pricing,
  cancellationPolicy: policyInput,
  sort: z.number().int().min(0).max(9999).default(0),
};

export const CreateRatePlanInput = z.object(planFields);
export type CreateRatePlanData = z.infer<typeof CreateRatePlanInput>;

export const UpdateRatePlanInput = z.object({ id: z.uuid(), ...planFields });
export type UpdateRatePlanData = z.infer<typeof UpdateRatePlanInput>;

export const SetRatePlanActiveInput = z.object({ id: z.uuid(), active: z.boolean() });

/** Stored derivation of a plan: `none` for a base plan, else basis points or minor units. */
export type Derivation = { kind: 'none' } | { kind: 'percent'; bps: number } | { kind: 'amount'; minor: bigint };

/** A plan's stored derivation columns as a Derivation (basis points fit easily in a number). */
export function storedDerivation(derivation: 'none' | 'percent' | 'amount', value: bigint): Derivation {
  return derivation === 'percent'
    ? { kind: 'percent', bps: Number.parseInt(value.toString(), 10) }
    : derivation === 'amount' ? { kind: 'amount', minor: value } : { kind: 'none' };
}

/** The pricing input as stored columns, in the property currency. Throws RangeError on a bad amount. */
export function toDerivation(input: CreateRatePlanData['pricing'], currency: string): Derivation & { parentId: string | null } {
  if (input.kind === 'base') {
    return { kind: 'none', parentId: null };
  }
  if (input.kind === 'percent') {
    return { kind: 'percent', bps: percentToBps(input.percent), parentId: input.parentId };
  }
  return { kind: 'amount', minor: toMinor(input.amount.replace(/^\+/, ''), currency), parentId: input.parentId };
}

/** The cancellation policy as entered → as stored (fixed fees in minor units). Throws RangeError on a bad amount. */
export function toStoredPolicy(input: CancellationPolicyInput, currency: string) {
  if (input.type === 'non_refundable') {
    return CancellationPolicySchema.parse(input);
  }
  const fee = input.fee.type === 'percent'
    ? { type: 'percent' as const, bps: percentToBps(input.fee.percent) }
    : input.fee.type === 'amount'
      ? { type: 'amount' as const, minor: toMinor(input.fee.amount, currency).toString() }
      : input.fee;
  return CancellationPolicySchema.parse({ type: 'free_until', before: input.before, fee });
}

/**
 * A derived plan's nightly price from its parent's (ADR-007): parent ± basis points (rounded half-up to
 * the minor unit) or ± a fixed amount. Null when the result isn't a positive price, so the night can't be
 * sold on that plan.
 */
export function derivePrice(parentMinor: bigint, derivation: Derivation): bigint | null {
  const price = derivation.kind === 'none'
    ? parentMinor
    : derivation.kind === 'percent'
      ? parentMinor + percentOf(parentMinor, derivation.bps)
      : parentMinor + derivation.minor;
  return price > 0n ? price : null;
}

/** Why a plan can't take `parent` as its parent, or null if it can (FR-4.1: one level of derivation). */
export function derivationProblem(
  plan: { id?: string; hasChildren: boolean },
  parent: { id: string; isBase: boolean; isActive: boolean } | undefined,
): 'parent_missing' | 'parent_self' | 'parent_derived' | 'parent_inactive' | 'has_children' | null {
  if (!parent) {
    return 'parent_missing';
  }
  if (parent.id === plan.id) {
    return 'parent_self';
  }
  if (!parent.isBase) {
    return 'parent_derived';
  }
  if (!parent.isActive) {
    return 'parent_inactive';
  }
  if (plan.hasChildren) {
    return 'has_children';
  }
  return null;
}

// Rate grid (FR-4.2, FR-4.3). Edits cover an inclusive night range, filtered by weekday (0 = Sunday, as
// Postgres `extract(dow)`), between the business date and the inventory horizon.

const nightRange = {
  from: z.iso.date(),
  to: z.iso.date(),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(days => new Set(days).size === days.length, 'Each weekday once'),
};
const toAfterFrom = (value: { from: string; to: string }, ctx: z.RefinementCtx) => {
  if (value.to < value.from) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be on or after the first night' });
  }
};

/** A positive price as typed: `"5000"`, `"4250.50"`. */
const PRICE = /^\d{1,9}(?:\.\d{1,3})?$/;
const price = z.string().trim().regex(PRICE).refine(value => !/^0+(?:\.0+)?$/.test(value), 'Above 0');
/** An extra-person charge: empty keeps the current one, 0 means none. */
const extra = z.string().trim().regex(PRICE).or(z.literal(''));

const priceChange = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('set'), amount: price, extraAdult: extra, extraChild: extra }),
  z.object({
    mode: z.literal('adjust'),
    by: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('percent'), percent: percentChange }),
      z.object({ kind: z.literal('amount'), amount: amountChange }),
    ]),
  }),
]);

export const SetPricesInput = z.object({
  ratePlanId: z.uuid(),
  roomTypeIds: z.array(z.uuid()).min(1).max(100),
  ...nightRange,
  change: priceChange,
}).superRefine(toAfterFrom);
export type SetPricesData = z.infer<typeof SetPricesInput>;

/** Locks or unlocks nightly prices (Unit 12.3): a locked night keeps the price staff set; rules skip it. */
export const LockPricesInput = z.object({
  ratePlanId: z.uuid(),
  roomTypeIds: z.array(z.uuid()).min(1).max(100),
  ...nightRange,
  locked: z.boolean(),
}).superRefine(toAfterFrom);
export type LockPricesData = z.infer<typeof LockPricesInput>;

// Dynamic pricing rules (Unit 12.3, FR-24.3). Occupancy is entered in whole percent, lead time in days;
// the adjustment as a signed percentage from −90 to +100.
const adjustment = z.string().trim().regex(PERCENT).refine((value) => {
  const bps = percentToBps(value);
  return bps >= -9000 && bps <= 10_000 && bps !== 0;
}, 'Between -90 and 100, not 0');
const bound = z.number().int().min(0).max(730).nullable();

export const SavePricingRuleInput = z.object({
  id: z.uuid().nullable(),
  ratePlanId: z.uuid(),
  roomTypeId: z.uuid().nullable(),
  name: z.string().trim().min(1).max(80),
  kind: z.enum(['occupancy', 'lead_time']),
  min: bound,
  max: bound,
  adjustment,
}).superRefine((value, ctx) => {
  if (value.min === null && value.max === null) {
    ctx.addIssue({ code: 'custom', path: ['min'], message: 'Set at least one bound' });
  }
  if (value.kind === 'occupancy') {
    for (const key of ['min', 'max'] as const) {
      if (value[key] !== null && value[key]! > 100) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'At most 100 %' });
      }
    }
  }
  if (value.min !== null && value.max !== null && value.max < value.min) {
    ctx.addIssue({ code: 'custom', path: ['max'], message: 'Not below the lower bound' });
  }
});
export type SavePricingRuleData = z.infer<typeof SavePricingRuleInput>;

export const SetPricingRuleActiveInput = z.object({ id: z.uuid(), active: z.boolean() });
export const DeletePricingRuleInput = z.object({ id: z.uuid() });

/** A non-negative whole or two-decimal percentage, or empty for no limit. */
const limit = z.string().trim().refine(value => value === '' || (/^\d{1,3}(?:\.\d{1,2})?$/.test(value)), 'A percentage');

/** How far a base plan's prices may fall and rise under its rules: "20" = at most −20 %; empty = no limit. */
export const SetPricingLimitsInput = z.object({
  ratePlanId: z.uuid(),
  floor: limit.refine(value => value === '' || percentToBps(value) <= 9000, 'At most 90'),
  ceiling: limit.refine(value => value === '' || percentToBps(value) <= 10_000, 'At most 100'),
});

const los = z.number().int().min(1).max(365).nullable();

/** Restrictions for a scope and range; with nothing set it clears them. Replaces what was there. */
export const SetRestrictionsInput = z.object({
  ratePlanId: z.uuid().nullable(),
  roomTypeId: z.uuid().nullable(),
  ...nightRange,
  minLos: los,
  maxLos: los,
  cta: z.boolean(),
  ctd: z.boolean(),
  stopSell: z.boolean(),
}).superRefine((value, ctx) => {
  toAfterFrom(value, ctx);
  if (value.minLos !== null && value.maxLos !== null && value.maxLos < value.minLos) {
    ctx.addIssue({ code: 'custom', path: ['maxLos'], message: 'At least the minimum stay' });
  }
});
export type SetRestrictionsData = z.infer<typeof SetRestrictionsInput>;

export type Restrictions = { minLos: number | null; maxLos: number | null; cta: boolean; ctd: boolean; stopSell: boolean };

const NO_RESTRICTIONS: Restrictions = { minLos: null, maxLos: null, cta: false, ctd: false, stopSell: false };

export const isRestricted = (r: Restrictions) => r.minLos !== null || r.maxLos !== null || r.cta || r.ctd || r.stopSell;

/**
 * The restrictions in force for one plan, room type and night, from every row that applies (its own, the
 * plan's for all types, the type's for all plans, and the property's): the strictest value wins.
 */
export function mergeRestrictions(rows: readonly Restrictions[]): Restrictions {
  return rows.reduce<Restrictions>((merged, row) => ({
    minLos: row.minLos === null ? merged.minLos : Math.max(merged.minLos ?? 0, row.minLos),
    maxLos: row.maxLos === null ? merged.maxLos : Math.min(merged.maxLos ?? Infinity, row.maxLos),
    cta: merged.cta || row.cta,
    ctd: merged.ctd || row.ctd,
    stopSell: merged.stopSell || row.stopSell,
  }), NO_RESTRICTIONS);
}

// Availability search (FR-4.5).

/** The longest stay one search covers. */
export const MAX_SEARCH_NIGHTS = 30;

export const AvailabilitySearchInput = z.object({
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.coerce.number().int().min(1).max(20),
  children: z.coerce.number().int().min(0).max(20),
}).superRefine((value, ctx) => {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
  } else if (daysBetween(value.arrival, value.departure) > MAX_SEARCH_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: `At most ${MAX_SEARCH_NIGHTS} nights` });
  }
});
export type AvailabilitySearch = z.infer<typeof AvailabilitySearchInput>;
