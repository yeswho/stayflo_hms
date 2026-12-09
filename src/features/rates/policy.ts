import * as z from 'zod';

// Cancellation policy of a rate plan (PRD FR-4.1), stored as jsonb on rate_plan. Either non-refundable,
// or free until a deadline before arrival, after which a fee applies. Money is minor units as a digit
// string (jsonb has no bigint); percentages are basis points. Fees are charged by Unit 2.3 (cancel) and
// night audit (no-show).

const deadline = z.object({
  value: z.number().int().min(1).max(365),
  unit: z.enum(['days', 'hours']),
});

const CancellationFee = z.discriminatedUnion('type', [
  z.object({ type: z.literal('first_night') }),
  z.object({ type: z.literal('full_stay') }),
  z.object({ type: z.literal('percent'), bps: z.number().int().min(1).max(10_000) }),
  z.object({ type: z.literal('amount'), minor: z.string().regex(/^[1-9]\d{0,14}$/) }),
]);

export const CancellationPolicySchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('non_refundable') }),
  z.object({ type: z.literal('free_until'), before: deadline, fee: CancellationFee }),
]);
export type CancellationPolicy = z.infer<typeof CancellationPolicySchema>;

/** The default for a new plan: free until 1 day before arrival, then the first night. */
export const DEFAULT_POLICY: CancellationPolicy = { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } };
