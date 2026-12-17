import * as z from 'zod';

// The setup wizard (/dashboard/setup, Unit 7.2, FR-1.1): a new property's first steps in order. Pure and
// client-safe: the page and the wizard share the step list and the inputs.

export const SETUP_STEPS = ['property', 'room_types', 'rooms', 'base_rate', 'taxes'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** A positive price as typed in the property currency: `"4500"`, `"4250.50"`. */
const PRICE = /^\d{1,9}(?:\.\d{1,3})?$/;

/**
 * The base rate step: one nightly price per active room type, set from the business date to the end of the
 * sellable horizon on the property's first base plan, created as `BAR` when it has none.
 */
export const SetBaseRateInput = z.object({
  taxInclusive: z.boolean(),
  prices: z.array(z.object({
    roomTypeId: z.uuid(),
    amount: z.string().trim().regex(PRICE).refine(value => !/^0+(?:\.0+)?$/.test(value), 'Above 0'),
  })).min(1).max(100),
});
export type SetBaseRateData = z.infer<typeof SetBaseRateInput>;

/** Confirms the taxes review, the last step: the property is set up. */
export const CompleteSetupInput = z.object({});

/** The base plan the wizard creates. */
export const BASE_PLAN = { code: 'BAR', name: 'Best available rate' } as const;
