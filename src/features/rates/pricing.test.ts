import type { PricingRuleSpec } from './pricing';
import { describe, expect, it } from 'vitest';
import { adjustedPrice, adjustmentFor, occupancyBps, ruleMatches } from './pricing';

// Dynamic pricing arithmetic (Unit 12.3): matching, summing, clamping and rounding.

const DLX = 'dlx';
const STD = 'std';
const occ = (minValue: number | null, maxValue: number | null, adjustmentBps: number, roomTypeId: string | null = null): PricingRuleSpec => ({ roomTypeId, kind: 'occupancy', minValue, maxValue, adjustmentBps });
const lead = (minValue: number | null, maxValue: number | null, adjustmentBps: number): PricingRuleSpec => ({ roomTypeId: null, kind: 'lead_time', minValue, maxValue, adjustmentBps });
const open = { floorBps: null, ceilingBps: null };

describe('occupancyBps', () => {
  it('counts sold rooms of the rooms to sell, out of order excluded, rounded down', () => {
    expect(occupancyBps({ physical: 10, outOfOrder: 0, sold: 8 })).toBe(8000);
    expect(occupancyBps({ physical: 10, outOfOrder: 2, sold: 6 })).toBe(7500);
    expect(occupancyBps({ physical: 3, outOfOrder: 0, sold: 1 })).toBe(3333);
    // Overbooked is still 100 %; nothing to sell counts as full
    expect(occupancyBps({ physical: 4, outOfOrder: 0, sold: 5 })).toBe(10_000);
    expect(occupancyBps({ physical: 2, outOfOrder: 2, sold: 0 })).toBe(10_000);
  });
});

describe('ruleMatches', () => {
  it('reads occupancy as [min, max) and lead time as [min, max] days, a null bound open', () => {
    const at = (occupancy: number, leadDays = 30, roomTypeId = DLX) => ({ roomTypeId, occupancyBps: occupancy, leadDays });

    expect(ruleMatches(occ(8000, null, 1000), at(8000))).toBe(true);
    expect(ruleMatches(occ(8000, null, 1000), at(7999))).toBe(false);
    expect(ruleMatches(occ(null, 3000, -1000), at(3000))).toBe(false);
    expect(ruleMatches(occ(null, 3000, -1000), at(2999))).toBe(true);
    expect(ruleMatches(lead(0, 3, -500), at(5000, 3))).toBe(true);
    expect(ruleMatches(lead(0, 3, -500), at(5000, 4))).toBe(false);
    expect(ruleMatches(lead(60, null, -1000), at(5000, 60))).toBe(true);
    // A rule for one room type ignores the others
    expect(ruleMatches(occ(0, null, 1000, STD), at(9000))).toBe(false);
  });
});

describe('adjustmentFor', () => {
  const full = { roomTypeId: DLX, occupancyBps: 9500, leadDays: 2 };

  it('adds every matching rule', () => {
    expect(adjustmentFor([occ(8000, null, 1000), lead(0, 3, -500), lead(30, null, -1000)], full, open)).toBe(500);
    expect(adjustmentFor([occ(8000, null, 1000), occ(9000, null, 1500)], full, open)).toBe(2500);
    expect(adjustmentFor([], full, open)).toBe(0);
  });

  it('clamps the sum to the plan\'s floor and ceiling, and never past −90 % or +100 %', () => {
    const rules = [occ(8000, null, 4000), occ(9000, null, 3000)];

    expect(adjustmentFor(rules, full, { floorBps: null, ceilingBps: 2500 })).toBe(2500);
    expect(adjustmentFor([lead(0, 5, -6000)], full, { floorBps: -2000, ceilingBps: null })).toBe(-2000);
    expect(adjustmentFor([occ(0, null, 9000), occ(0, null, 9000)], full, open)).toBe(10_000);
    expect(adjustmentFor([lead(0, 5, -9000), lead(0, 5, -9000)], full, open)).toBe(-9000);
  });
});

describe('adjustedPrice', () => {
  it('adjusts the base by basis points, rounded half-up, never below one minor unit', () => {
    expect(adjustedPrice(10_000_00n, 1000)).toBe(11_000_00n);
    expect(adjustedPrice(4_333_33n, 750)).toBe(4_658_33n); // 4333.33 × 1.075 = 4658.329…
    expect(adjustedPrice(10_000_00n, -9000)).toBe(1_000_00n);
    expect(adjustedPrice(1n, -9000)).toBe(1n);
    expect(adjustedPrice(10_000_00n, 0)).toBe(10_000_00n);
  });
});
