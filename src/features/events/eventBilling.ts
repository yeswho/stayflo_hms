import type { ChargeTax } from '@/utils/tax';
import { allocate, percentOf } from '@/utils/money';
import { computeTaxes } from '@/utils/tax';

// What an event charges (Unit 14.3, PRD FR-27.2, FR-27.3, ARCHITECTURE §7.14). Pure: no database, clock or
// server imports, so the event form can show a live subtotal with the same arithmetic the service posts.
// Money is bigint minor units; percentages are basis points.
//
// People are billed at the higher of guaranteed and actual: a package per day on max(guaranteed, actual),
// a meal on max(planned plates, plates served). A discount on a line comes off that line; a discount on the
// event comes off what is left, shared out over the items in proportion, without losing a paisa.

export type Discount = { kind: 'percent'; bps: number } | { kind: 'amount'; minor: bigint };

export type BillingDay = { date: string; guaranteed: number; actual: number | null };
type BillingSession = { ref: string; date: string; venue: string; priceMinor: bigint; chargeCodeId: string | null };
export type BillingMeal = { ref: string; date: string; name: string; plannedPlates: number; servedPlates: number | null; unitPriceMinor: bigint; chargeCodeId: string | null };
export type BillingLine = {
  ref: string;
  kind: 'package' | 'extra' | 'other';
  description: string;
  chargeCodeId: string | null;
  /** Extras and other charges: how many. A package is per person per day covered instead. */
  quantity: number;
  unitPriceMinor: bigint;
  /** The days a package covers. */
  dates: readonly string[];
  discount: Discount | null;
};
export type BillingInput = {
  days: readonly BillingDay[];
  sessions: readonly BillingSession[];
  meals: readonly BillingMeal[];
  lines: readonly BillingLine[];
  discount: Discount | null;
};

type BilledItem = {
  ref: string;
  kind: 'session' | 'meal' | BillingLine['kind'];
  description: string;
  date: string | null;
  chargeCodeId: string | null;
  /** Units billed: 1 hire, plates, person-days or the quantity. */
  quantity: number;
  unitPriceMinor: bigint;
  /** quantity × unit price. */
  grossMinor: bigint;
  /** This line's own discount, then its share of the event's. */
  lineDiscountMinor: bigint;
  eventDiscountMinor: bigint;
  netMinor: bigint;
};

export type Bill = {
  items: BilledItem[];
  /** Before any discount and tax. */
  grossMinor: bigint;
  lineDiscountMinor: bigint;
  eventDiscountMinor: bigint;
  /** Every discount together: what the front desk limit is measured on. */
  discountMinor: bigint;
  /** After discounts, before tax. */
  netMinor: bigint;
};

/** People billed for a day: the guaranteed headcount, or more when more came. */
export const billedPeople = (day: BillingDay) => Math.max(day.guaranteed, day.actual ?? day.guaranteed);

/** Plates billed for a meal: the planned plates, or more when more were served. */
export const billedPlates = (meal: Pick<BillingMeal, 'plannedPlates' | 'servedPlates'>) => Math.max(meal.plannedPlates, meal.servedPlates ?? meal.plannedPlates);

/** What a discount takes off `base`: a percentage rounded half-up, or an amount, never more than the base. */
export function discountOf(base: bigint, discount: Discount | null): bigint {
  if (!discount || base <= 0n) {
    return 0n;
  }
  const off = discount.kind === 'percent' ? percentOf(base, discount.bps) : discount.minor;
  return off > base ? base : off;
}

export function bill(input: BillingInput): Bill {
  const people = new Map(input.days.map(day => [day.date, billedPeople(day)]));
  const items: Omit<BilledItem, 'eventDiscountMinor' | 'netMinor'>[] = [];

  for (const s of input.sessions) {
    items.push({ ref: s.ref, kind: 'session', description: s.venue, date: s.date, chargeCodeId: s.chargeCodeId, quantity: 1, unitPriceMinor: s.priceMinor, grossMinor: s.priceMinor, lineDiscountMinor: 0n });
  }
  for (const m of input.meals) {
    const plates = billedPlates(m);
    items.push({ ref: m.ref, kind: 'meal', description: m.name, date: m.date, chargeCodeId: m.chargeCodeId, quantity: plates, unitPriceMinor: m.unitPriceMinor, grossMinor: m.unitPriceMinor * BigInt(plates), lineDiscountMinor: 0n });
  }
  for (const l of input.lines) {
    const quantity = l.kind === 'package' ? l.dates.reduce((sum, date) => sum + (people.get(date) ?? 0), 0) : l.quantity;
    const gross = l.unitPriceMinor * BigInt(quantity);
    items.push({ ref: l.ref, kind: l.kind, description: l.description, date: null, chargeCodeId: l.chargeCodeId, quantity, unitPriceMinor: l.unitPriceMinor, grossMinor: gross, lineDiscountMinor: discountOf(gross, l.discount) });
  }

  const afterLines = items.map(item => item.grossMinor - item.lineDiscountMinor);
  const subtotal = afterLines.reduce((sum, value) => sum + value, 0n);
  const eventDiscount = discountOf(subtotal, input.discount);
  const shares = eventDiscount > 0n ? allocate(eventDiscount, afterLines) : afterLines.map(() => 0n);
  const billed = items.map((item, i) => ({ ...item, eventDiscountMinor: shares[i]!, netMinor: afterLines[i]! - shares[i]! }));

  const sum = (pick: (item: BilledItem) => bigint) => billed.reduce((total, item) => total + pick(item), 0n);
  const lineDiscount = sum(item => item.lineDiscountMinor);
  return {
    items: billed,
    grossMinor: sum(item => item.grossMinor),
    lineDiscountMinor: lineDiscount,
    eventDiscountMinor: eventDiscount,
    discountMinor: lineDiscount + eventDiscount,
    netMinor: sum(item => item.netMinor),
  };
}

/** The front desk limit (FR-27.3): every discount together, as a share of the charges before tax. */
export function overDiscountLimit(billed: Pick<Bill, 'grossMinor' | 'discountMinor'>, limitBps: number): boolean {
  return billed.discountMinor * 10_000n > billed.grossMinor * BigInt(limitBps);
}

/** A cancellation fee: a percentage of the estimate before tax, or an amount. */
export function cancellationFee(netMinor: bigint, fee: Discount | null): bigint {
  if (!fee) {
    return 0n;
  }
  return fee.kind === 'percent' ? percentOf(netMinor, fee.bps) : fee.minor;
}

/** One posting at close: an item's charge, and its discount as a negative line of the same charge code. */
export type PlannedPosting = { sourceRef: string; chargeCodeId: string; quantity: number; unitAmountMinor: bigint; description: string; persons: number; discountOf: string | null };

/**
 * What closing posts (and the estimate taxes): per item, quantity × unit price under its charge code, then
 * its discounts as one negative line, so service charge and VAT fall on what is charged. `eventId` keys the
 * source refs (`event:<event>:<item>`), so a second close posts nothing.
 */
export function postingPlan(eventId: string, billed: Bill, labels: { discount: (description: string) => string }): PlannedPosting[] {
  const plan: PlannedPosting[] = [];
  for (const item of billed.items) {
    if (!item.chargeCodeId || item.grossMinor === 0n) {
      continue;
    }
    const persons = Math.max(1, item.kind === 'session' || item.kind === 'extra' || item.kind === 'other' ? 1 : item.quantity);
    const ref = `event:${eventId}:${item.ref}`;
    plan.push({ sourceRef: ref, chargeCodeId: item.chargeCodeId, quantity: item.quantity, unitAmountMinor: item.unitPriceMinor, description: item.description, persons, discountOf: null });
    const off = item.lineDiscountMinor + item.eventDiscountMinor;
    if (off > 0n) {
      plan.push({ sourceRef: `${ref}:discount`, chargeCodeId: item.chargeCodeId, quantity: -1, unitAmountMinor: off, description: labels.discount(item.description), persons, discountOf: ref });
    }
  }
  return plan;
}

/** One tax as the estimate totals it, e.g. Service charge 10 %. */
export type EstimateTax = { name: string; rateBps: number | null; amountMinor: bigint };

/**
 * The taxes posting `plan` would add on `businessDate`, summed by tax name and rate: what the estimate, the
 * event form's live total and the quotation show, so all three agree to the paisa with what closing posts.
 */
export function taxesOf(plan: readonly PlannedPosting[], rulesOf: (chargeCodeId: string) => readonly ChargeTax[], currency: string, businessDate: string) {
  const taxes = new Map<string, EstimateTax>();
  for (const posting of plan) {
    const lines = computeTaxes(
      { amountMinor: posting.unitAmountMinor * BigInt(posting.quantity), currency, nights: 1, persons: posting.persons, inclusive: false, businessDate },
      rulesOf(posting.chargeCodeId),
    );
    for (const line of lines) {
      const key = `${line.name}|${line.rateBps ?? ''}`;
      const total = taxes.get(key) ?? { name: line.name, rateBps: line.rateBps, amountMinor: 0n };
      total.amountMinor += line.amountMinor;
      taxes.set(key, total);
    }
  }
  const list = [...taxes.values()];
  return { taxes: list, taxMinor: list.reduce((sum, t) => sum + t.amountMinor, 0n) };
}
