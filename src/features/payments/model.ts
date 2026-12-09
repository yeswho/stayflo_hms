import * as z from 'zod';

// Inputs of the payment gateway actions (Unit 4.5).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/**
 * Switch a gateway on or off for the property, choose sandbox or live, and (optionally) replace its
 * secret key. A blank key keeps the stored one; the key itself is never sent back to the browser.
 */
export const SaveGatewayInput = z.object({
  provider: z.enum(['khalti']),
  enabled: z.boolean(),
  testMode: z.boolean(),
  secretKey: z.preprocess(blankToNull, z.string().trim().min(16).max(200).regex(/^[\w-]+$/).nullable()),
});
export type SaveGatewayData = z.output<typeof SaveGatewayInput>;

/** Ask the guest to pay `amount` (property currency) on a folio window through a gateway (FR-11.2). */
export const CreateIntentInput = z.object({
  folioId: z.uuid(),
  provider: z.enum(['khalti']),
  amount: z.string().trim().regex(/^\d{1,12}(?:\.\d{1,3})?$/),
});
export type CreateIntentData = z.output<typeof CreateIntentInput>;

/** Ask the provider now whether an intent was paid (staff "Check status"). */
export const CheckIntentInput = z.object({ intentId: z.uuid() });

/** Pay a gateway payment back through the gateway (FR-11.4), whole or in part, with a reason. */
export const GatewayRefundInput = z.object({
  folioId: z.uuid(),
  paymentId: z.uuid(),
  amount: z.string().trim().regex(/^\d{1,12}(?:\.\d{1,3})?$/),
  reason: z.string().trim().min(3).max(300),
});
export type GatewayRefundData = z.output<typeof GatewayRefundInput>;
