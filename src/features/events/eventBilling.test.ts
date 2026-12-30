import type { BillingInput } from './eventBilling';
import { describe, expect, it } from 'vitest';
import { bill, billedPeople, billedPlates, cancellationFee, discountOf, overDiscountLimit, postingPlan } from './eventBilling';

const HALL = 'hall-code';
const FOOD = 'food-code';
const PKG = 'pkg-code';

const input = (over: Partial<BillingInput> = {}): BillingInput => ({
  days: [{ date: '2027-01-05', guaranteed: 50, actual: null }, { date: '2027-01-06', guaranteed: 50, actual: null }],
  sessions: [],
  meals: [],
  lines: [],
  discount: null,
  ...over,
});

describe('people and plates billed', () => {
  it('bills the guaranteed headcount, or the actual when more came', () => {
    expect(billedPeople({ date: 'd', guaranteed: 50, actual: null })).toBe(50);
    expect(billedPeople({ date: 'd', guaranteed: 50, actual: 55 })).toBe(55);
    expect(billedPeople({ date: 'd', guaranteed: 50, actual: 40 })).toBe(50);
  });

  it('bills the planned plates, or the served ones when more were served', () => {
    expect(billedPlates({ plannedPlates: 50, servedPlates: null })).toBe(50);
    expect(billedPlates({ plannedPlates: 50, servedPlates: 55 })).toBe(55);
    expect(billedPlates({ plannedPlates: 50, servedPlates: 40 })).toBe(50);
  });
});

describe('bill', () => {
  it('bills a package per day on the higher of guaranteed and actual, and a meal per plate', () => {
    const result = bill(input({
      days: [{ date: '2027-01-05', guaranteed: 50, actual: 55 }, { date: '2027-01-06', guaranteed: 50, actual: 40 }],
      meals: [{ ref: 'm1', date: '2027-01-05', name: 'Lunch buffet', plannedPlates: 50, servedPlates: 55, unitPriceMinor: 1200_00n, chargeCodeId: FOOD }],
      lines: [{ ref: 'l1', kind: 'package', description: 'Training package', chargeCodeId: PKG, quantity: 1, unitPriceMinor: 2500_00n, dates: ['2027-01-05', '2027-01-06'], discount: null }],
    }));
    const [meal, pkg] = result.items;

    expect(meal).toMatchObject({ quantity: 55, grossMinor: 66_000_00n });
    // 55 on the first day and 50 (the guarantee) on the second
    expect(pkg).toMatchObject({ quantity: 105, grossMinor: 262_500_00n });
    expect(result.grossMinor).toBe(328_500_00n);
    expect(result.netMinor).toBe(328_500_00n);
  });

  it('counts only the days a package covers', () => {
    const result = bill(input({ lines: [{ ref: 'l1', kind: 'package', description: 'Day one', chargeCodeId: PKG, quantity: 1, unitPriceMinor: 100_00n, dates: ['2027-01-06'], discount: null }] }));

    expect(result.items[0]!.quantity).toBe(50);
  });

  it('takes a line discount off its line, then shares the event discount out without losing a paisa', () => {
    const result = bill(input({
      sessions: [{ ref: 's1', date: '2027-01-05', venue: 'Everest Hall', priceMinor: 333_33n, chargeCodeId: HALL }],
      lines: [{ ref: 'l1', kind: 'extra', description: 'Projector', chargeCodeId: PKG, quantity: 2, unitPriceMinor: 500_00n, dates: [], discount: { kind: 'percent', bps: 1000 } }],
      discount: { kind: 'amount', minor: 100_01n },
    }));
    const [hall, projector] = result.items;

    expect(projector!.lineDiscountMinor).toBe(100_00n);
    expect(result.lineDiscountMinor).toBe(100_00n);
    expect(result.eventDiscountMinor).toBe(100_01n);
    expect(hall!.eventDiscountMinor + projector!.eventDiscountMinor).toBe(100_01n);
    expect(result.discountMinor).toBe(200_01n);
    expect(result.netMinor).toBe(333_33n + 1000_00n - 200_01n);
  });

  it('rounds a percentage half-up in minor units and never discounts below zero', () => {
    expect(discountOf(333n, { kind: 'percent', bps: 1500 })).toBe(50n); // 49.95
    expect(discountOf(100n, { kind: 'amount', minor: 500n })).toBe(100n);
    expect(discountOf(0n, { kind: 'percent', bps: 1000 })).toBe(0n);
  });
});

describe('the front desk limit', () => {
  it('is measured on every discount together against the charges before tax', () => {
    expect(overDiscountLimit({ grossMinor: 1000_00n, discountMinor: 100_00n }, 1000)).toBe(false);
    expect(overDiscountLimit({ grossMinor: 1000_00n, discountMinor: 120_00n }, 1000)).toBe(true);
    expect(overDiscountLimit({ grossMinor: 1000_00n, discountMinor: 1n }, 0)).toBe(true);
  });
});

describe('cancellation fee', () => {
  it('is a percentage of the estimate before tax, or an amount', () => {
    expect(cancellationFee(60_000_00n, { kind: 'percent', bps: 2500 })).toBe(15_000_00n);
    expect(cancellationFee(60_000_00n, { kind: 'amount', minor: 15_000_00n })).toBe(15_000_00n);
    expect(cancellationFee(60_000_00n, null)).toBe(0n);
  });
});

describe('postingPlan', () => {
  it('posts each item once under its code, and its discount as a negative line of the same code', () => {
    const result = bill(input({
      sessions: [{ ref: 'session:1', date: '2027-01-05', venue: 'Everest Hall', priceMinor: 10_000_00n, chargeCodeId: HALL }],
      meals: [{ ref: 'meal:1', date: '2027-01-05', name: 'Lunch', plannedPlates: 50, servedPlates: null, unitPriceMinor: 0n, chargeCodeId: FOOD }],
      discount: { kind: 'percent', bps: 1000 },
    }));
    const plan = postingPlan('ev', result, { discount: d => `Discount · ${d}` });

    // A free meal posts nothing
    expect(plan).toEqual([
      { sourceRef: 'event:ev:session:1', chargeCodeId: HALL, quantity: 1, unitAmountMinor: 10_000_00n, description: 'Everest Hall', persons: 1, discountOf: null },
      { sourceRef: 'event:ev:session:1:discount', chargeCodeId: HALL, quantity: -1, unitAmountMinor: 1000_00n, description: 'Discount · Everest Hall', persons: 1, discountOf: 'event:ev:session:1' },
    ]);
  });

  it('leaves out an item without a charge code', () => {
    const result = bill(input({ sessions: [{ ref: 's', date: '2027-01-05', venue: 'Hall', priceMinor: 100n, chargeCodeId: null }] }));

    expect(postingPlan('ev', result, { discount: d => d })).toEqual([]);
  });
});
