import type { Derivation, Restrictions } from './model';
import type { ChargeTax, TaxLine } from '@/features/accounting';
import { computeTaxes } from '@/features/accounting';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { derivePrice, mergeRestrictions } from './model';

// Pure quote for one room type on one rate plan (PRD FR-4.5, ADR-007): nightly prices with derivation and
// occupancy extras, restrictions evaluated with reasons, and the tax breakdown. No database access: the
// caller loads prices and restrictions (queries.ts, the reservation service in Unit 2.2).

export type Occupancy = { adults: number; children: number };

type RoomTypeLimits = { baseOccupancy: number; maxOccupancy: number; maxAdults: number; maxChildren: number };

/** The base plan's stored price for a night (the source of a derived plan's price). */
export type StoredPrice = { amountMinor: bigint; extraAdultMinor: bigint; extraChildMinor: bigint };

export type QuoteRequest = {
  arrival: string;
  /** The morning the guest leaves; the stay is the nights arrival … departure − 1. */
  departure: string;
  occupancy: Occupancy;
  roomType: RoomTypeLimits;
  plan: { derivation: Derivation; taxInclusive: boolean };
  currency: string;
  /** Stored prices by night, of the plan itself or, for a derived plan, of its parent. */
  prices: Readonly<Record<string, StoredPrice | undefined>>;
  /** Every restriction row that applies to this plan and room type, by date, departure day included. */
  restrictions: Readonly<Record<string, readonly Restrictions[] | undefined>>;
  /** The taxes the room charge code carries (Unit 4.1); empty when the property has none set up. */
  taxes: readonly ChargeTax[];
};

/** Why a plan can't be sold for this stay. `night` is the date the reason applies to. */
export type QuoteProblem
  = | { reason: 'occupancy'; limit: 'max_occupancy' | 'max_adults' | 'max_children'; value: number }
    | { reason: 'min_los'; value: number; night: string }
    | { reason: 'max_los'; value: number; night: string }
    | { reason: 'cta'; night: string }
    | { reason: 'ctd'; night: string }
    | { reason: 'stop_sell'; night: string }
    | { reason: 'no_price'; night: string };

type QuoteNight = { night: string; roomMinor: bigint; extrasMinor: bigint; totalMinor: bigint };

export type Quote
  = | {
    ok: true;
    nights: QuoteNight[];
    /** Sum of the nightly totals, as priced (tax included when the plan is tax-inclusive). */
    subtotalMinor: bigint;
    taxes: TaxLine[];
    /** What the guest pays: the subtotal, plus taxes unless the plan is tax-inclusive. */
    totalMinor: bigint;
  }
  | {
    ok: false;
    problems: QuoteProblem[];
    /** The nights that did have a price (an override at booking records them as the quoted price). */
    nights: QuoteNight[];
  };

/** Guests beyond the base occupancy, adults first: they pay the extra-adult or extra-child charge. */
export function extraGuests(occupancy: Occupancy, baseOccupancy: number) {
  const extraAdults = Math.max(0, occupancy.adults - baseOccupancy);
  const freeSlots = Math.max(0, baseOccupancy - occupancy.adults);
  return { extraAdults, extraChildren: Math.max(0, occupancy.children - freeSlots) };
}

/** The nights of a stay: arrival … departure − 1. */
export function stayNights(arrival: string, departure: string) {
  return Array.from({ length: Math.max(0, daysBetween(arrival, departure)) }, (_, i) => addDays(arrival, i));
}

/**
 * Prices a stay or explains why it can't be sold. Every problem is reported, not just the first, so the
 * desk can see that a stay is both too short and closed to arrival. Rules (FR-4.3):
 * - occupancy within the room type's limits;
 * - min and max length of stay, read on the arrival night;
 * - closed to arrival on the arrival night, closed to departure on the departure day;
 * - stop-sell, and a price, on every night of the stay.
 * A derived plan adjusts the room price; extra-guest charges come from the base plan unchanged.
 */
export function quote(request: QuoteRequest): Quote {
  const { occupancy, roomType, arrival, departure } = request;
  const problems: QuoteProblem[] = [];
  const nights = stayNights(arrival, departure);
  const at = (date: string) => mergeRestrictions(request.restrictions[date] ?? []);

  const guests = occupancy.adults + occupancy.children;
  if (guests > roomType.maxOccupancy) {
    problems.push({ reason: 'occupancy', limit: 'max_occupancy', value: roomType.maxOccupancy });
  }
  if (occupancy.adults > roomType.maxAdults) {
    problems.push({ reason: 'occupancy', limit: 'max_adults', value: roomType.maxAdults });
  }
  if (occupancy.children > roomType.maxChildren) {
    problems.push({ reason: 'occupancy', limit: 'max_children', value: roomType.maxChildren });
  }

  const onArrival = at(arrival);
  if (onArrival.minLos !== null && nights.length < onArrival.minLos) {
    problems.push({ reason: 'min_los', value: onArrival.minLos, night: arrival });
  }
  if (onArrival.maxLos !== null && nights.length > onArrival.maxLos) {
    problems.push({ reason: 'max_los', value: onArrival.maxLos, night: arrival });
  }
  if (onArrival.cta) {
    problems.push({ reason: 'cta', night: arrival });
  }
  if (at(departure).ctd) {
    problems.push({ reason: 'ctd', night: departure });
  }

  const { extraAdults, extraChildren } = extraGuests(occupancy, roomType.baseOccupancy);
  const priced: QuoteNight[] = [];
  for (const night of nights) {
    if (at(night).stopSell) {
      problems.push({ reason: 'stop_sell', night });
    }
    const stored = request.prices[night];
    const room = stored ? derivePrice(stored.amountMinor, request.plan.derivation) : null;
    if (!stored || room === null) {
      problems.push({ reason: 'no_price', night });
      continue;
    }
    const extras = stored.extraAdultMinor * BigInt(extraAdults) + stored.extraChildMinor * BigInt(extraChildren);
    priced.push({ night, roomMinor: room, extrasMinor: extras, totalMinor: room + extras });
  }

  if (problems.length > 0) {
    return { ok: false, problems, nights: priced };
  }
  const subtotalMinor = priced.reduce((sum, night) => sum + night.totalMinor, 0n);
  // Per night, as night audit posts them (and slab rules depend on the night's price), then summed by code
  const taxes: TaxLine[] = [];
  for (const night of priced) {
    for (const line of computeTaxes({
      amountMinor: night.totalMinor,
      currency: request.currency,
      nights: 1,
      persons: guests,
      inclusive: request.plan.taxInclusive,
      businessDate: night.night,
    }, request.taxes)) {
      // By tax code version: a rate change inside the stay shows as two lines
      const same = taxes.find(existing => existing.taxCodeId === line.taxCodeId);
      if (same) {
        same.baseMinor += line.baseMinor;
        same.amountMinor += line.amountMinor;
      } else {
        taxes.push({ ...line });
      }
    }
  }
  // Inclusive lines are already in the subtotal; exclusive ones are added
  const addedMinor = taxes.filter(line => !line.inclusive).reduce((sum, line) => sum + line.amountMinor, 0n);
  return {
    ok: true,
    nights: priced,
    subtotalMinor,
    taxes,
    totalMinor: subtotalMinor + addedMinor,
  };
}
