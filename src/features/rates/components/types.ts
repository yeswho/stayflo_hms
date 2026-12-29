import type { RatePlanRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';

// Serializable rows the rate plans page passes from the server to its client components.

export type { RatePlanRow };

export type PropertyRef = { propertySlug: string; propertyId: string };

export type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

export type RatePlanActions = {
  createRatePlan: PropertyAction;
  updateRatePlan: PropertyAction;
  setRatePlanActive: PropertyAction;
};

export type RateGridActions = {
  setPrices: PropertyAction;
  setRestrictions: PropertyAction;
  lockPrices: PropertyAction;
};

export type { AvailabilityResult } from '../availability';

export type { RateCell, RateGridData } from '../queries';
