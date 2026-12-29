'use server';

import type { AvailabilityResult } from './availability';
import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';
import { AvailabilitySearchInput, CreateRatePlanInput, DeletePricingRuleInput, LockPricesInput, SavePricingRuleInput, SetPricesInput, SetPricingLimitsInput, SetPricingRuleActiveInput, SetRatePlanActiveInput, SetRestrictionsInput, UpdateRatePlanInput } from './model';
import { getRulePreview } from './queries';
import { searchAvailability } from './searchAvailability';
import * as pricing from './service/pricing';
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

export const lockPrices = action(
  { name: 'rate_price.lock', scope: 'property', permission: 'rates.manage', input: LockPricesInput },
  ({ ctx, tx, input, audit }) => pricing.lockPrices(ctx, tx, input, audit),
);

// Dynamic pricing rules (/dashboard/[propertySlug]/rates/rules, Unit 12.3): rates.manage.

export const savePricingRule = action(
  { name: 'pricing_rule.save', scope: 'property', permission: 'rates.manage', input: SavePricingRuleInput, idempotent: true },
  ({ ctx, tx, input, audit }) => pricing.savePricingRule(ctx, tx, input, audit),
);

export const setPricingRuleActive = action(
  { name: 'pricing_rule.set_active', scope: 'property', permission: 'rates.manage', input: SetPricingRuleActiveInput },
  ({ ctx, tx, input, audit }) => pricing.setPricingRuleActive(ctx, tx, input, audit),
);

export const deletePricingRule = action(
  { name: 'pricing_rule.delete', scope: 'property', permission: 'rates.manage', input: DeletePricingRuleInput },
  ({ ctx, tx, input, audit }) => pricing.deletePricingRule(ctx, tx, input, audit),
);

export const setPricingLimits = action(
  { name: 'rate_plan.pricing_limits', scope: 'property', permission: 'rates.manage', input: SetPricingLimitsInput },
  ({ ctx, tx, input, audit }) => pricing.setPricingLimits(ctx, tx, input, audit),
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

/**
 * What switching a pricing rule on or off would change (Unit 12.3), for the rules page's preview sheet.
 * A read, so not an `action()`: it resolves the property from the session and needs `rates.read`.
 */
export async function previewPricingRule(propertySlug: string, ruleId: unknown, active: unknown) {
  if (typeof propertySlug !== 'string' || typeof ruleId !== 'string' || typeof active !== 'boolean' || !/^[0-9a-f-]{36}$/i.test(ruleId)) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'rates.read')) {
    return null;
  }
  return getRulePreview(ctx, ruleId, active);
}
