import { percentOf } from '@/utils/money';

// Dynamic pricing arithmetic (Unit 12.3, FR-24.3, ADR-039). Pure: the service reads the facts of each night
// and writes what these return. Every price is computed from the base price staff set, so evaluating twice
// gives the same result (rules never compound).

export type PricingRuleSpec = {
  roomTypeId: string | null;
  kind: 'occupancy' | 'lead_time';
  /** Occupancy in basis points `[min, max)`, lead time in days `[min, max]`; null is open. */
  minValue: number | null;
  maxValue: number | null;
  adjustmentBps: number;
};

/** A night of a room type, as rules see it. */
export type NightFacts = { roomTypeId: string; occupancyBps: number; leadDays: number };

/** The plan's limits on the summed adjustment, in basis points (floor ≤ 0 ≤ ceiling); null is open. */
export type PricingLimits = { floorBps: number | null; ceilingBps: number | null };

/**
 * The room type's occupancy that night in basis points: rooms sold (group blocks included) of the rooms it
 * can sell (out of order excluded), rounded down, at most 100 %. A type with nothing to sell counts as full.
 */
export function occupancyBps(inventory: { physical: number; outOfOrder: number; sold: number }): number {
  const sellable = inventory.physical - inventory.outOfOrder;
  if (sellable <= 0) {
    return 10_000;
  }
  return Math.min(10_000, Math.max(0, Math.floor((inventory.sold * 10_000) / sellable)));
}

export function ruleMatches(rule: PricingRuleSpec, night: NightFacts): boolean {
  if (rule.roomTypeId !== null && rule.roomTypeId !== night.roomTypeId) {
    return false;
  }
  if (rule.kind === 'occupancy') {
    return (rule.minValue === null || night.occupancyBps >= rule.minValue) && (rule.maxValue === null || night.occupancyBps < rule.maxValue);
  }
  return (rule.minValue === null || night.leadDays >= rule.minValue) && (rule.maxValue === null || night.leadDays <= rule.maxValue);
}

/** The adjustment for a night: the sum of every matching rule, clamped to the plan's limits. */
export function adjustmentFor(rules: readonly PricingRuleSpec[], night: NightFacts, limits: PricingLimits): number {
  const sum = rules.reduce((total, rule) => total + (ruleMatches(rule, night) ? rule.adjustmentBps : 0), 0);
  const floor = Math.max(limits.floorBps ?? -9000, -9000);
  const ceiling = Math.min(limits.ceilingBps ?? 10_000, 10_000);
  return Math.min(ceiling, Math.max(floor, sum));
}

/** The base price adjusted by basis points, rounded half-up to the minor unit, never below 1. */
export function adjustedPrice(baseMinor: bigint, bps: number): bigint {
  const price = baseMinor + percentOf(baseMinor, bps);
  return price < 1n ? 1n : price;
}
