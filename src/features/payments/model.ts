import * as z from 'zod';

// Inputs of the payment gateway actions (Units 4.5–4.6).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

const credential = (pattern: RegExp, min: number, max: number) =>
  z.preprocess(blankToNull, z.string().trim().min(min).max(max).regex(pattern).nullable());

/**
 * Switch a gateway on or off for the property, choose sandbox or live, and (optionally) replace its
 * credentials: all of them together, or none to keep the stored ones. They are never sent back.
 */
export const SaveGatewayInput = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('khalti'),
    enabled: z.boolean(),
    testMode: z.boolean(),
    secretKey: credential(/^[\w-]+$/, 16, 200),
  }),
  // Unit 4.6: Fonepay issues a merchant code, an API user and password, and a secret key for the DV signature
  z.object({
    provider: z.literal('fonepay'),
    enabled: z.boolean(),
    testMode: z.boolean(),
    merchantCode: credential(/^[\w-]+$/, 2, 40),
    username: credential(/^\S+$/, 2, 100),
    password: credential(/^.+$/, 4, 200),
    secretKey: credential(/^\S+$/, 8, 200),
  }),
]);
export type SaveGatewayData = z.output<typeof SaveGatewayInput>;

/** Ask the guest to pay `amount` (property currency) on a folio window through a gateway (FR-11.2). */
export const CreateIntentInput = z.object({
  folioId: z.uuid(),
  provider: z.enum(['khalti', 'fonepay']),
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
