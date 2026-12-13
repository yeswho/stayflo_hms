'use server';

import type { AvailabilityResult } from './availability';
import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';
import { AvailabilitySearchInput, CreateRatePlanInput, SetPricesInput, SetRatePlanActiveInput, SetRestrictionsInput, UpdateRatePlanInput } from './model';
import { searchAvailability } from './searchAvailability';
import * as grid from './service/rateGrid';
import * as plans from './service/ratePlans';

// Rate plans page (/dashboard/[propertySlug]/rates/plans): GM, revenue manager and org admin (rates.manage, PRD §3).

export const createRatePlan = action(
  { name: 'rate_plan.create', scope: 'property', permission: 'rates.manage', input: CreateRatePlanInput, idempotent: true },
  ({ ctx, tx, input, audit }) => plans.createRatePlan(ctx, tx, input, audit),
);

export const updateRatePlan = action(
  { name: 'rate_plan.update', scope: 'property', permission: 'rates.manage', input: UpdateRatePlanInput },
  ({ ctx, tx, input, audit }) => plans.updateRatePlan(ctx, tx, input, audit),
);

export const setRatePlanActive = action(
  { name: 'rate_plan.set_active', scope: 'property', permission: 'rates.manage', input: SetRatePlanActiveInput },
  ({ ctx, tx, input, audit }) => plans.setRatePlanActive(ctx, tx, input, audit),
);

// Rate grid (/dashboard/[propertySlug]/rates): rates.manage.

export const setPrices = action(
  { name: 'rate_price.set', scope: 'property', permission: 'rates.manage', input: SetPricesInput },
  ({ ctx, tx, input, audit }) => grid.setPrices(ctx, tx, input, audit),
);

export const setRestrictions = action(
  { name: 'rate_restriction.set', scope: 'property', permission: 'rates.manage', input: SetRestrictionsInput },
  ({ ctx, tx, input, audit }) => grid.setRestrictions(ctx, tx, input, audit),
);

/**
 * The availability search for the booking form, which searches without leaving the page. A read, so not an
 * `action()`: it resolves the property from the session and checks access itself. Null without access or
 * for an invalid search.
 */
export async function lookupAvailability(propertySlug: string, search: unknown): Promise<AvailabilityResult | null> {
  const parsed = AvailabilitySearchInput.safeParse(search);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'rates.read') && !can(ctx, 'reservation.create')) {
    return null;
  }
  return searchAvailability(ctx, parsed.data);
}
