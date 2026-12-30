import type { BillingInput, Discount } from '../eventBilling';
import type { AmountKind, LineKind } from '../model';
import type { EventDetail, EventFormOptions } from '../queries';
import { toMinor } from '@/utils/money';
import { percentBps } from '../model';

// What the event form edits before it is sent (Unit 14.3): meals, other charges, discounts and terms as typed,
// and the live subtotal before tax the form shows as they change. Plain functions, so the components stay lean.

export type MealDraft = { menuItemId: string; time: string; plates: string; note: string };
export type DiscountDraft = { kind: '' | AmountKind; value: string; reason: string };
export type LineDraft = { kind: LineKind; description: string; chargeCodeId: string; quantity: string; price: string; dates: string[]; discount: DiscountDraft };
export type TermsDraft = { discount: DiscountDraft; freeCancelUntil: string; cancelFee: { kind: AmountKind; value: string } };

type Fields = EventDetail['fields'];

export const NO_DISCOUNT: DiscountDraft = { kind: '', value: '', reason: '' };

export const discountDraft = (d: Fields['discount']): DiscountDraft => (d ? { kind: d.kind, value: d.value, reason: d.reason } : NO_DISCOUNT);

export const mealDrafts = (meals: Fields['days'][number]['meals']): MealDraft[] =>
  meals.map(m => ({ menuItemId: m.menuItemId, time: m.time, plates: String(m.plates), note: m.note ?? '' }));

export const lineDrafts = (lines: Fields['lines']): LineDraft[] =>
  lines.map(l => ({ kind: l.kind, description: l.description, chargeCodeId: l.chargeCodeId, quantity: String(l.quantity), price: l.price, dates: l.dates, discount: discountDraft(l.discount) }));

export function newLine(kind: LineKind, options: EventFormOptions, dates: string[]): LineDraft {
  return { kind, description: '', chargeCodeId: options.defaultCodes[kind] ?? options.chargeCodes[0]?.id ?? '', quantity: '1', price: '', dates: kind === 'package' ? dates : [], discount: NO_DISCOUNT };
}

export const discountInput = (d: DiscountDraft) => (d.kind === '' ? null : { kind: d.kind, value: d.value, reason: d.reason });

const whole = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));

export const mealInput = (m: MealDraft) => ({ menuItemId: m.menuItemId, time: m.time, plates: whole(m.plates), note: m.note });

export const lineInput = (l: LineDraft) => ({
  kind: l.kind,
  description: l.description,
  chargeCodeId: l.chargeCodeId,
  quantity: l.kind === 'package' ? 1 : whole(l.quantity),
  price: l.price,
  dates: l.kind === 'package' ? l.dates : [],
  discount: discountInput(l.discount),
});

/** Minor units of a typed amount, or 0 while it isn't one yet: the live subtotal never throws. */
function minorOf(value: string, currency: string): bigint {
  try {
    return /^\d{1,9}(?:\.\d{1,3})?$/.test(value.trim()) ? toMinor(value.trim(), currency) : 0n;
  } catch {
    return 0n;
  }
}

function discountOfDraft(d: DiscountDraft, currency: string): Discount | null {
  if (d.kind === 'percent') {
    const bps = percentBps(d.value);
    return bps === null ? null : { kind: 'percent', bps: Math.min(bps, 10_000) };
  }
  return d.kind === 'amount' ? { kind: 'amount', minor: minorOf(d.value, currency) } : null;
}

const count = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/**
 * The form's live figures before tax, from what is typed: hire, meals at their planned plates, other
 * charges and the discounts. The estimate with service charge and VAT is the page's, after saving.
 */
export function previewInput(
  days: { date: string; guaranteed: string; actual: string; sessions: { price: string }[]; meals: MealDraft[] }[],
  lines: LineDraft[],
  discount: DiscountDraft,
  options: EventFormOptions,
  currency: string,
  storedMealPrices: Map<string, string>,
): BillingInput {
  const priceOf = (date: string, itemId: string) => storedMealPrices.get(`${date}|${itemId}`) ?? options.catering.find(c => c.id === itemId)?.price ?? '';
  return {
    days: days.map(d => ({ date: d.date, guaranteed: count(d.guaranteed), actual: d.actual.trim() === '' ? null : count(d.actual) })),
    sessions: days.flatMap((d, i) => d.sessions.map((s, j) => ({ ref: `s${i}.${j}`, date: d.date, venue: '', priceMinor: minorOf(s.price, currency), chargeCodeId: null }))),
    meals: days.flatMap((d, i) => d.meals.map((m, j) => ({ ref: `m${i}.${j}`, date: d.date, name: '', plannedPlates: count(m.plates), servedPlates: null, unitPriceMinor: minorOf(priceOf(d.date, m.menuItemId), currency), chargeCodeId: null }))),
    lines: lines.map((l, i) => ({ ref: `l${i}`, kind: l.kind, description: '', chargeCodeId: null, quantity: count(l.quantity), unitPriceMinor: minorOf(l.price, currency), dates: l.dates, discount: discountOfDraft(l.discount, currency) })),
    discount: discountOfDraft(discount, currency),
  };
}
