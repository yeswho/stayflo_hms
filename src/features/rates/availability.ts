import type { AvailabilitySearch, Restrictions } from './model';
import type { Quote, StoredPrice } from './quote';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gte, inArray, lt, lte } from 'drizzle-orm';
import { chargeTaxesIn } from '@/features/accounting';
import { horizonEnd } from '@/features/inventory';
import { ratePlanAccount, roomType, roomTypeInventory } from '@/models/Schema';
import { addDays } from '@/utils/BusinessDate';
import { storedDerivation } from './model';
import { quote, stayNights } from './quote';
import { ratePlan, ratePrice, rateRestriction } from './schema';
import 'server-only';

// Availability search (PRD FR-4.5): for a stay and occupancy, each active room type with the rooms left
// to sell and a quote per active rate plan. Reads everything in five queries, then quotes in memory.

type AvailabilityPlan = {
  id: string;
  code: string;
  name: string;
  mealPlan: 'EP' | 'CP' | 'MAP' | 'AP';
  taxInclusive: boolean;
  quote: Quote;
};

type AvailabilityRoomType = {
  id: string;
  code: string;
  name: string;
  maxOccupancy: number;
  /** Rooms still sellable on every night of the stay, overbooking allowance included (0 when sold out). */
  remaining: number;
  /** Selling one more would use the overbooking allowance on at least one night. */
  overbooking: boolean;
  plans: AvailabilityPlan[];
};

/**
 * What a search needs to know about the property. A staff page passes its TenantContext; the public website
 * (Unit 10.2) builds this from the property row, as it has no session.
 */
export type QuoteScope = Pick<TenantContext, 'orgId' | 'propertyId' | 'currency' | 'businessDate'>;

export type AvailabilityResult
  = | { ok: true; nights: number; currency: string; types: AvailabilityRoomType[] }
    | { ok: false; reason: 'past' | 'beyond_horizon'; date: string };

/** A stay the hotel can't sell at all: it starts before the business date or ends beyond the horizon. */
export function rangeRefusal(ctx: QuoteScope, search: AvailabilitySearch): AvailabilityResult | null {
  if (search.arrival < ctx.businessDate) {
    return { ok: false, reason: 'past', date: ctx.businessDate };
  }
  if (addDays(search.departure, -1) > horizonEnd(ctx.businessDate)) {
    return { ok: false, reason: 'beyond_horizon', date: horizonEnd(ctx.businessDate) };
  }
  return null;
}

/**
 * The availability search inside the caller's transaction, optionally for one room type and plan. The
 * booking service quotes through this, so a booking is priced exactly as the search showed it. `onlineOnly`
 * keeps the plans marked bookable online: the website's search (Unit 10.2) and, from 10.3, its bookings.
 * `accountId` keeps the plans negotiated for that company account (Unit 12.2): the partner portal's search.
 */
export async function availabilityIn(
  tx: DbExecutor,
  ctx: QuoteScope,
  search: AvailabilitySearch,
  only?: { roomTypeId: string; ratePlanId: string },
  options: { onlineOnly?: boolean; accountId?: string } = {},
): Promise<AvailabilityResult> {
  const refused = rangeRefusal(ctx, search);
  if (refused) {
    return refused;
  }
  const nights = stayNights(search.arrival, search.departure);

  const types = await tx
    .select({
      id: roomType.id,
      code: roomType.code,
      name: roomType.name,
      baseOccupancy: roomType.baseOccupancy,
      maxOccupancy: roomType.maxOccupancy,
      maxAdults: roomType.maxAdults,
      maxChildren: roomType.maxChildren,
    })
    .from(roomType)
    .where(and(
      eq(roomType.orgId, ctx.orgId),
      eq(roomType.propertyId, ctx.propertyId),
      eq(roomType.isActive, true),
      only ? eq(roomType.id, only.roomTypeId) : undefined,
    ))
    .orderBy(asc(roomType.sort), asc(roomType.code));
  const typeIds = types.map(type => type.id);
  if (typeIds.length === 0) {
    return { ok: true, nights: nights.length, currency: ctx.currency, types: [] };
  }

  const plans = (await tx
    .select({
      id: ratePlan.id,
      code: ratePlan.code,
      name: ratePlan.name,
      parentId: ratePlan.parentId,
      derivation: ratePlan.derivation,
      derivationValue: ratePlan.derivationValue,
      mealPlan: ratePlan.mealPlan,
      taxInclusive: ratePlan.taxInclusive,
      bookableOnline: ratePlan.bookableOnline,
    })
    .from(ratePlan)
    .where(and(
      eq(ratePlan.orgId, ctx.orgId),
      eq(ratePlan.propertyId, ctx.propertyId),
      eq(ratePlan.isActive, true),
    ))
    .orderBy(asc(ratePlan.sort), asc(ratePlan.code)))
    // A derived plan is sellable only while its parent is active
    .filter((plan, _i, all) => plan.parentId === null || all.some(parent => parent.id === plan.parentId))
    // After the parent check: a derived plan sold online needs its parent active, not online
    .filter(plan => !options.onlineOnly || plan.bookableOnline)
    .filter(plan => !only || plan.id === only.ratePlanId);
  if (options.accountId) {
    const linked = new Set((await tx
      .select({ id: ratePlanAccount.ratePlanId })
      .from(ratePlanAccount)
      .where(and(eq(ratePlanAccount.orgId, ctx.orgId), eq(ratePlanAccount.companyAccountId, options.accountId)))).map(row => row.id));
    plans.splice(0, plans.length, ...plans.filter(plan => linked.has(plan.id)));
  }

  const inventory = await tx
    .select({
      roomTypeId: roomTypeInventory.roomTypeId,
      night: roomTypeInventory.stayDate,
      physical: roomTypeInventory.physical,
      outOfOrder: roomTypeInventory.outOfOrder,
      sold: roomTypeInventory.sold,
      allowance: roomTypeInventory.overbookAllowance,
    })
    .from(roomTypeInventory)
    .where(and(
      eq(roomTypeInventory.orgId, ctx.orgId),
      inArray(roomTypeInventory.roomTypeId, typeIds),
      gte(roomTypeInventory.stayDate, search.arrival),
      lt(roomTypeInventory.stayDate, search.departure),
    ));

  const sourceIds = [...new Set(plans.map(plan => plan.parentId ?? plan.id))];
  const prices = sourceIds.length === 0
    ? []
    : await tx
        .select({
          ratePlanId: ratePrice.ratePlanId,
          roomTypeId: ratePrice.roomTypeId,
          night: ratePrice.stayDate,
          amountMinor: ratePrice.amountMinor,
          extraAdultMinor: ratePrice.extraAdultMinor,
          extraChildMinor: ratePrice.extraChildMinor,
        })
        .from(ratePrice)
        .where(and(
          eq(ratePrice.orgId, ctx.orgId),
          inArray(ratePrice.ratePlanId, sourceIds),
          inArray(ratePrice.roomTypeId, typeIds),
          gte(ratePrice.stayDate, search.arrival),
          lt(ratePrice.stayDate, search.departure),
        ));

  // The departure day is included: closed to departure is read on it
  const restrictions = await tx
    .select({
      ratePlanId: rateRestriction.ratePlanId,
      roomTypeId: rateRestriction.roomTypeId,
      night: rateRestriction.stayDate,
      minLos: rateRestriction.minLos,
      maxLos: rateRestriction.maxLos,
      cta: rateRestriction.cta,
      ctd: rateRestriction.ctd,
      stopSell: rateRestriction.stopSell,
    })
    .from(rateRestriction)
    .where(and(eq(rateRestriction.orgId, ctx.orgId), eq(rateRestriction.propertyId, ctx.propertyId), gte(rateRestriction.stayDate, search.arrival), lte(rateRestriction.stayDate, search.departure)));

  // Room nights are taxed as the room charge code is (Unit 4.1); none set up means no taxes
  const taxes = await chargeTaxesIn(tx, ctx, { systemKey: 'room' });
  const inventoryAt = new Map(inventory.map(row => [`${row.roomTypeId}|${row.night}`, row]));
  const priceAt = new Map(prices.map(p => [`${p.ratePlanId}|${p.roomTypeId}|${p.night}`, p]));
  const occupancy = { adults: search.adults, children: search.children };

  return {
    ok: true,
    nights: nights.length,
    currency: ctx.currency,
    types: types.map((type): AvailabilityRoomType => {
      // A night without an inventory row (never materialized) has nothing to sell
      const left = nights.map((night) => {
        const row = inventoryAt.get(`${type.id}|${night}`);
        return row
          ? { all: row.physical - row.outOfOrder + row.allowance - row.sold, withoutOverbooking: row.physical - row.outOfOrder - row.sold }
          : { all: 0, withoutOverbooking: 0 };
      });
      const remaining = Math.max(0, Math.min(...left.map(l => l.all)));

      return {
        id: type.id,
        code: type.code,
        name: type.name,
        maxOccupancy: type.maxOccupancy,
        remaining,
        overbooking: remaining > 0 && left.some(l => l.withoutOverbooking <= 0),
        plans: plans.map((plan) => {
          const source = plan.parentId ?? plan.id;
          const applies = restrictions.filter(r => (r.ratePlanId === null || r.ratePlanId === plan.id) && (r.roomTypeId === null || r.roomTypeId === type.id));
          const byNight: Record<string, Restrictions[]> = {};
          for (const r of applies) {
            (byNight[r.night] ??= []).push(r);
          }
          const stored: Record<string, StoredPrice | undefined> = Object.fromEntries(nights.map(night => [night, priceAt.get(`${source}|${type.id}|${night}`)]));
          return {
            id: plan.id,
            code: plan.code,
            name: plan.name,
            mealPlan: plan.mealPlan,
            taxInclusive: plan.taxInclusive,
            quote: quote({
              arrival: search.arrival,
              departure: search.departure,
              occupancy,
              roomType: type,
              plan: { derivation: storedDerivation(plan.derivation, plan.derivationValue), taxInclusive: plan.taxInclusive },
              currency: ctx.currency,
              prices: stored,
              restrictions: byNight,
              taxes,
            }),
          };
        }),
      };
    }),
  };
}
