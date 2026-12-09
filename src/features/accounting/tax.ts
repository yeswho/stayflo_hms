// Tax engine (ADR-010, PRD FR-12.1). A pure function: the caller passes the charge and the taxes its
// charge code carries (tax codes joined with their rules); nothing here reads the database or the clock.
// Money is bigint minor units throughout; percentages are basis points.
import { divRoundHalfUp, percentOf } from '@/utils/money';

/** What is being taxed: one charge, e.g. one room night. */
export type TaxableCharge = {
  /** The charge amount in minor units: before tax when `inclusive` is false, including tax when true. Signed: a reversal is negative. */
  amountMinor: bigint;
  currency: string;
  /** Room nights the charge covers, for fixed per-night and per-person taxes. */
  nights: number;
  /** Guests the charge covers, for fixed per-person taxes. */
  persons: number;
  /** The amount already contains its taxes and must be split, not added to (a tax-inclusive rate plan). */
  inclusive: boolean;
  /** The hotel date the charge belongs to, to pick the tax codes valid on it. */
  businessDate: string;
};

/**
 * One tax a charge code carries: a tax code version (`tax_code`) and the rule linking it to the charge
 * code (`tax_rule`, with its optional slab).
 */
export type ChargeTax = {
  taxCodeId: string;
  code: string;
  name: string;
  kind: 'percent' | 'fixed_per_night' | 'fixed_per_person';
  /** Percent taxes. */
  rateBps: number | null;
  /** Fixed taxes: per night, or per person per night. */
  amountMinor: bigint | null;
  /** This tax is always contained in the price, even on a charge that is otherwise exclusive. */
  inclusive: boolean;
  /** Taxes are applied in ascending order; each order's base includes every earlier order's tax. */
  compoundOrder: number;
  /** [validFrom, validTo) on the business date; null is open-ended. */
  validFrom: string | null;
  validTo: string | null;
  /** Applies only when the charge per night is within [slabMin, slabMax); null is open-ended. */
  slabMinMinor: bigint | null;
  slabMaxMinor: bigint | null;
};

/** One tax on a charge, e.g. service charge 10 % or VAT 13 %. */
export type TaxLine = {
  taxCodeId: string;
  code: string;
  name: string;
  /** Basis points for a percentage tax, null for a fixed one. */
  rateBps: number | null;
  /** The amount the tax was computed on, in minor units (includes earlier taxes when compounding). */
  baseMinor: bigint;
  amountMinor: bigint;
  /** Contained in the charge amount (split out of it) rather than added on top. */
  inclusive: boolean;
};

/** Exact rational in bigint, for the inclusive back-calculation. */
type Frac = { n: bigint; d: bigint };
const frac = (n: bigint, d = 1n): Frac => ({ n, d });
const add = (a: Frac, b: Frac): Frac => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const mul = (a: Frac, b: Frac): Frac => ({ n: a.n * b.n, d: a.d * b.d });

const abs = (value: bigint) => (value < 0n ? -value : value);
const sign = (value: bigint) => (value < 0n ? -1n : 1n);

/** The taxes that apply to this charge: valid on its date and, for slab rules, matching its price per night. */
export function applicableTaxes(charge: TaxableCharge, taxes: readonly ChargeTax[]): ChargeTax[] {
  const perNights = BigInt(Math.max(1, charge.nights));
  const gross = abs(charge.amountMinor);
  const seen = new Set<string>();
  return taxes
    .filter((tax) => {
      if ((tax.validFrom !== null && charge.businessDate < tax.validFrom) || (tax.validTo !== null && charge.businessDate >= tax.validTo)) {
        return false;
      }
      // Compared as amount ≥ min × nights rather than dividing, so no rounding decides a slab
      if ((tax.slabMinMinor !== null && gross < tax.slabMinMinor * perNights) || (tax.slabMaxMinor !== null && gross >= tax.slabMaxMinor * perNights)) {
        return false;
      }
      if (seen.has(tax.taxCodeId)) {
        return false;
      }
      seen.add(tax.taxCodeId);
      return true;
    })
    .sort((a, b) => a.compoundOrder - b.compoundOrder || a.code.localeCompare(b.code));
}

function fixedAmount(charge: TaxableCharge, tax: ChargeTax) {
  const units = BigInt(charge.nights) * (tax.kind === 'fixed_per_person' ? BigInt(charge.persons) : 1n);
  return (tax.amountMinor ?? 0n) * units * sign(charge.amountMinor);
}

/** The lines on a given net amount, each rounded half-up, in compound order. */
function linesOn(net: bigint, charge: TaxableCharge, taxes: ChargeTax[]): TaxLine[] {
  const lines: TaxLine[] = [];
  let earlier = 0n;
  let order = taxes[0]?.compoundOrder;
  let inOrder = 0n;
  for (const tax of taxes) {
    if (tax.compoundOrder !== order) {
      earlier += inOrder;
      inOrder = 0n;
      order = tax.compoundOrder;
    }
    const base = net + earlier;
    const amount = tax.kind === 'percent' ? percentOf(base, tax.rateBps ?? 0) : fixedAmount(charge, tax);
    inOrder += amount;
    lines.push({ taxCodeId: tax.taxCodeId, code: tax.code, name: tax.name, rateBps: tax.kind === 'percent' ? tax.rateBps : null, baseMinor: base, amountMinor: amount, inclusive: charge.inclusive || tax.inclusive });
  }
  return lines;
}

/**
 * The tax lines for a charge, in compound order (ARCHITECTURE §7 "Ledger rules").
 *
 * - A percent tax is `rate × base`, where the base is the net amount plus every tax of a lower compound
 *   order (taxes of the same order share a base). Nepal: room 10,000 → service charge 10 % = 1,000 →
 *   VAT 13 % on 11,000 = 1,430.
 * - A fixed tax is its amount per night, or per person per night.
 * - Each line is rounded half-up on its own, in minor units.
 * - Inclusive lines (the charge is inclusive, or the tax always is) are split out of the amount: the net
 *   is back-calculated exactly, and **net + inclusive lines = amount** to the paisa (`netOf`). When no
 *   net rounds consistently, the net absorbs at most 2 paisa, so its first line's base may differ from it
 *   by that much. Exclusive lines are added on top.
 * - A negative amount (a reversal) gives exactly the negated lines.
 */
export function computeTaxes(charge: TaxableCharge, chargeTaxes: readonly ChargeTax[]): TaxLine[] {
  const taxes = applicableTaxes(charge, chargeTaxes);
  if (taxes.length === 0 || charge.amountMinor === 0n) {
    return [];
  }
  const included = (tax: ChargeTax) => charge.inclusive || tax.inclusive;
  if (!taxes.some(included)) {
    return linesOn(charge.amountMinor, charge, taxes);
  }

  // Each tax as an exact linear function a·net + b of the net amount, then solve
  // amount = net + Σ(inclusive) (a·net + b) for net.
  let earlierA = frac(0n);
  let earlierB = frac(0n);
  let orderA = frac(0n);
  let orderB = frac(0n);
  let order = taxes[0]!.compoundOrder;
  let inclA = frac(0n);
  let inclB = frac(0n);
  for (const tax of taxes) {
    if (tax.compoundOrder !== order) {
      earlierA = add(earlierA, orderA);
      earlierB = add(earlierB, orderB);
      orderA = frac(0n);
      orderB = frac(0n);
      order = tax.compoundOrder;
    }
    const [a, b] = tax.kind === 'percent'
      ? [mul(frac(BigInt(tax.rateBps ?? 0), 10_000n), add(frac(1n), earlierA)), mul(frac(BigInt(tax.rateBps ?? 0), 10_000n), earlierB)]
      : [frac(0n), frac(fixedAmount(charge, tax))];
    orderA = add(orderA, a);
    orderB = add(orderB, b);
    if (included(tax)) {
      inclA = add(inclA, a);
      inclB = add(inclB, b);
    }
  }
  // net = (amount − B) / (1 + A)
  const top = add(frac(charge.amountMinor), mul(frac(-1n), inclB));
  const bottom = add(frac(1n), inclA);
  const solved = divRoundHalfUp(top.n * bottom.d, top.d * bottom.n);
  if (sign(solved) !== sign(charge.amountMinor) && solved !== 0n) {
    throw new RangeError(`Inclusive fixed taxes exceed the charge amount ${charge.amountMinor}`);
  }

  // Each line is rounded on its own, so some amounts have no net whose rounded lines add back to them
  // exactly (net + lines moves in steps of ~1.24 paisa under 10 % + 13 %). Take a net next to the exact
  // solution that does add up when there is one; otherwise the net absorbs the paisa or two left over.
  // Either way every line stays exactly round(rate × its stated base).
  const includedSum = (lines: TaxLine[]) => lines.filter(l => l.inclusive).reduce((sum, l) => sum + l.amountMinor, 0n);
  for (const step of [0n, -1n, 1n, -2n, 2n]) {
    const lines = linesOn(solved + step, charge, taxes);
    if (solved + step + includedSum(lines) === charge.amountMinor) {
      return lines;
    }
  }
  return linesOn(solved, charge, taxes);
}

/** The net of a charge: the amount less its inclusive lines. */
export function netOf(charge: Pick<TaxableCharge, 'amountMinor'>, lines: readonly TaxLine[]): bigint {
  return charge.amountMinor - lines.filter(l => l.inclusive).reduce((sum, l) => sum + l.amountMinor, 0n);
}
