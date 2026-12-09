import * as z from 'zod';

// Accounting settings inputs (Unit 4.1, FR-12.1, FR-12.2). Money arrives as decimal strings and becomes
// minor units in the service, in the property's currency; percentages become basis points here.

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export const CHARGE_CATEGORIES = ['room', 'fnb', 'misc'] as const;
export const TAX_KINDS = ['percent', 'fixed_per_night', 'fixed_per_person'] as const;

const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value);
const name = z.string().trim().min(2).max(80);
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;
/** A positive amount with at most the currency's decimals (checked when converted): `"250.50"`. */
const AMOUNT = /^\d{1,9}(?:\.\d{1,3})?$/;
const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** `"12.5"` → `1250` basis points. */
export function percentToBps(percent: string): number {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(percent.trim());
  if (!match) {
    throw new RangeError(`Not a percentage: ${percent}`);
  }
  return Number.parseInt(match[1]!, 10) * 100 + Number.parseInt((match[2] ?? '').padEnd(2, '0'), 10);
}

/** `1250` → `"12.5"`. */
export function bpsToPercent(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const rest = bps % 100;
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0').replace(/0$/, '')}`;
}

export const CreateAccountInput = z.object({
  code: z.preprocess(upper, z.string().regex(/^[0-9A-Z][0-9A-Z.-]{0,15}$/)),
  name,
  type: z.enum(ACCOUNT_TYPES),
});
export type CreateAccountData = z.output<typeof CreateAccountInput>;

/** The code and type stay as created: postings and journals will refer to them. */
export const UpdateAccountInput = z.object({ id: z.uuid(), name, isActive: z.boolean() });
export type UpdateAccountData = z.output<typeof UpdateAccountInput>;

/** A tax a charge code carries, by tax code (every version of it), optionally within a slab of the price per night. */
const chargeTax = z.object({
  code: z.string().min(1).max(12),
  slabMin: z.preprocess(blankToNull, z.string().trim().regex(AMOUNT).nullable()),
  slabMax: z.preprocess(blankToNull, z.string().trim().regex(AMOUNT).nullable()),
});
export type ChargeTaxInput = z.output<typeof chargeTax>;

const chargeFields = {
  name,
  category: z.enum(CHARGE_CATEGORIES),
  revenueAccountId: z.uuid(),
  taxes: z.array(chargeTax).max(20),
};

export const CreateChargeCodeInput = z.object({
  code: z.preprocess(upper, z.string().regex(/^[A-Z][A-Z0-9_]{0,11}$/)),
  ...chargeFields,
});
export type CreateChargeCodeData = z.output<typeof CreateChargeCodeInput>;

export const UpdateChargeCodeInput = z.object({ id: z.uuid(), isActive: z.boolean(), ...chargeFields });
export type UpdateChargeCodeData = z.output<typeof UpdateChargeCodeInput>;

/** What a tax charges. A percent tax takes `percent`; a fixed one takes `amount`. */
const taxRate = {
  kind: z.enum(TAX_KINDS),
  percent: z.preprocess(blankToNull, z.string().trim().regex(PERCENT).refine(v => percentToBps(v) > 0 && percentToBps(v) <= 10_000, 'Above 0, at most 100').nullable()),
  amount: z.preprocess(blankToNull, z.string().trim().regex(AMOUNT).refine(v => !/^0+(?:\.0+)?$/.test(v), 'Not 0').nullable()),
  inclusive: z.boolean(),
  compoundOrder: z.number().int().min(1).max(9),
};
function rateGiven(value: { kind: string; percent: string | null; amount: string | null }, ctx: z.RefinementCtx) {
  if (value.kind === 'percent' && value.percent === null) {
    ctx.addIssue({ code: 'custom', path: ['percent'], message: 'Required' });
  }
  if (value.kind !== 'percent' && value.amount === null) {
    ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Required' });
  }
}

export const CreateTaxCodeInput = z.object({
  code: z.preprocess(upper, z.string().regex(/^[A-Z][A-Z0-9_]{0,11}$/)),
  name,
  accountId: z.uuid(),
  ...taxRate,
}).superRefine(rateGiven);
export type CreateTaxCodeData = z.output<typeof CreateTaxCodeInput>;

/** The name and the account it is owed to change in place, on every version. */
export const UpdateTaxCodeInput = z.object({ code: z.string().min(1).max(12), name, accountId: z.uuid() });
export type UpdateTaxCodeData = z.output<typeof UpdateTaxCodeInput>;

/**
 * A new rate from a date on (FR-12.1 validity): the current version ends the day before and a new one
 * starts, carrying the same charge codes. `end` stops charging the tax from that date instead.
 */
export const ChangeTaxRateInput = z.discriminatedUnion('end', [
  z.object({ end: z.literal(false), code: z.string().min(1).max(12), from: z.iso.date(), ...taxRate }),
  z.object({ end: z.literal(true), code: z.string().min(1).max(12), from: z.iso.date() }),
]).superRefine((value, ctx) => {
  if (!value.end) {
    rateGiven(value, ctx);
  }
});
export type ChangeTaxRateData = z.output<typeof ChangeTaxRateInput>;

export const SeedDefaultsInput = z.object({});

/** Journalize every business day so far that has postings waiting (Unit 4.7). Nothing to fill in. */
export const PostJournalInput = z.object({});
