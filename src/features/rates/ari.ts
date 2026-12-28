import type { Restrictions } from './model';
import type { DbExecutor } from '@/server/db';
import { and, eq, gte, inArray, lte } from 'drizzle-orm';
import { roomType, roomTypeInventory } from '@/models/Schema';
import { derivePrice, mergeRestrictions, storedDerivation } from './model';
import { extraGuests } from './quote';
import { ratePlan, ratePrice, rateRestriction } from './schema';
import 'server-only';

// What a channel manager is told (Unit 9.3, ARCHITECTURE §7.5): for room types, plans and nights, the
// rooms left to sell, each plan's nightly price for a number of guests, and its restrictions. Read in
// four queries; the same rules as the availability search, so an OTA sells what the desk would.

type Scope = { orgId: string; propertyId: string };

type AriGrid = {
  /** Rooms left on a night: physical − out of order − sold, never below 0. The overbooking allowance is the desk's, not sold online. */
  available: (roomTypeId: string, night: string) => number;
  /** The plan is active and so is its parent: it can be priced and sold. */
  sellable: (ratePlanId: string) => boolean;
  /** The room price for `guests` adults (extra adults beyond the base occupancy included), or null without a price. */
  price: (roomTypeId: string, ratePlanId: string, night: string, guests: number) => bigint | null;
  /** The strictest restrictions that apply to the room type and plan on the night. */
  restrictions: (roomTypeId: string, ratePlanId: string, night: string) => Restrictions;
};

export async function ariGrid(tx: DbExecutor, scope: Scope, query: { roomTypeIds: string[]; ratePlanIds: string[]; from: string; to: string }): Promise<AriGrid> {
  const typeIds = query.roomTypeIds.length ? query.roomTypeIds : ['00000000-0000-0000-0000-000000000000'];
  const types = await tx
    .select({ id: roomType.id, baseOccupancy: roomType.baseOccupancy, isActive: roomType.isActive })
    .from(roomType)
    .where(and(eq(roomType.orgId, scope.orgId), eq(roomType.propertyId, scope.propertyId), inArray(roomType.id, typeIds)));
  const plans = await tx
    .select({ id: ratePlan.id, parentId: ratePlan.parentId, isActive: ratePlan.isActive, derivation: ratePlan.derivation, derivationValue: ratePlan.derivationValue })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, scope.orgId), eq(ratePlan.propertyId, scope.propertyId)));
  const planById = new Map(plans.map(plan => [plan.id, plan]));
  const sources = [...new Set(query.ratePlanIds.map(id => planById.get(id)?.parentId ?? id))];

  const inventory = await tx
    .select({ roomTypeId: roomTypeInventory.roomTypeId, night: roomTypeInventory.stayDate, physical: roomTypeInventory.physical, outOfOrder: roomTypeInventory.outOfOrder, sold: roomTypeInventory.sold })
    .from(roomTypeInventory)
    .where(and(eq(roomTypeInventory.orgId, scope.orgId), inArray(roomTypeInventory.roomTypeId, typeIds), gte(roomTypeInventory.stayDate, query.from), lte(roomTypeInventory.stayDate, query.to)));
  const prices = sources.length === 0
    ? []
    : await tx
        .select({ ratePlanId: ratePrice.ratePlanId, roomTypeId: ratePrice.roomTypeId, night: ratePrice.stayDate, amountMinor: ratePrice.amountMinor, extraAdultMinor: ratePrice.extraAdultMinor })
        .from(ratePrice)
        .where(and(eq(ratePrice.orgId, scope.orgId), inArray(ratePrice.ratePlanId, sources), inArray(ratePrice.roomTypeId, typeIds), gte(ratePrice.stayDate, query.from), lte(ratePrice.stayDate, query.to)));
  const restrictionRows = await tx
    .select({ ratePlanId: rateRestriction.ratePlanId, roomTypeId: rateRestriction.roomTypeId, night: rateRestriction.stayDate, minLos: rateRestriction.minLos, maxLos: rateRestriction.maxLos, cta: rateRestriction.cta, ctd: rateRestriction.ctd, stopSell: rateRestriction.stopSell })
    .from(rateRestriction)
    .where(and(eq(rateRestriction.orgId, scope.orgId), eq(rateRestriction.propertyId, scope.propertyId), gte(rateRestriction.stayDate, query.from), lte(rateRestriction.stayDate, query.to)));

  const typeById = new Map(types.map(type => [type.id, type]));
  const inventoryAt = new Map(inventory.map(row => [`${row.roomTypeId}|${row.night}`, row]));
  const priceAt = new Map(prices.map(row => [`${row.ratePlanId}|${row.roomTypeId}|${row.night}`, row]));
  const restrictionsOn = new Map<string, typeof restrictionRows>();
  for (const row of restrictionRows) {
    restrictionsOn.set(row.night, [...restrictionsOn.get(row.night) ?? [], row]);
  }
  const sellable = (id: string) => {
    const plan = planById.get(id);
    return Boolean(plan?.isActive) && (plan!.parentId === null || Boolean(planById.get(plan!.parentId)?.isActive));
  };

  return {
    available: (roomTypeId, night) => {
      const row = inventoryAt.get(`${roomTypeId}|${night}`);
      return row && typeById.get(roomTypeId)?.isActive ? Math.max(0, row.physical - row.outOfOrder - row.sold) : 0;
    },
    sellable,
    price: (roomTypeId, ratePlanId, night, guests) => {
      const plan = planById.get(ratePlanId);
      const type = typeById.get(roomTypeId);
      const stored = plan && priceAt.get(`${plan.parentId ?? plan.id}|${roomTypeId}|${night}`);
      if (!plan || !type || !stored) {
        return null;
      }
      const room = derivePrice(stored.amountMinor, storedDerivation(plan.derivation, plan.derivationValue));
      if (room === null) {
        return null;
      }
      // A derived plan adjusts the room price; extra-guest charges come from the base plan unchanged (quote())
      return room + stored.extraAdultMinor * BigInt(extraGuests({ adults: guests, children: 0 }, type.baseOccupancy).extraAdults);
    },
    restrictions: (roomTypeId, ratePlanId, night) => mergeRestrictions((restrictionsOn.get(night) ?? [])
      .filter(row => (row.ratePlanId === null || row.ratePlanId === ratePlanId) && (row.roomTypeId === null || row.roomTypeId === roomTypeId))),
  };
}
