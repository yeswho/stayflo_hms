import * as z from 'zod';

// StayFlo's own Stripe account (Unit 12.4, ADR-040): subscriptions of hotel groups outside Nepal, billed by
// StayFlo's non-Nepal entity. App only (the billing page and its webhook); the worker never bills.

export const billingSchema = {
  /** StayFlo's Stripe secret key (`sk_test_` or `sk_live_`), or a restricted key with Checkout, Billing portal and Subscriptions. */
  STRIPE_BILLING_SECRET_KEY: z.string().regex(/^[rs]k_(?:test|live)_\w+$/).optional(),
  /** The signing secret of the `/api/webhooks/stripe-billing` endpoint in that account. */
  STRIPE_BILLING_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
};

/** Both secrets, or null: without them groups outside Nepal are billed by hand, like Nepali ones. */
export function stripeBilling(source: Record<string, string | undefined> = process.env): { secretKey: string; webhookSecret: string } | null {
  const parsed = z.object({ secretKey: billingSchema.STRIPE_BILLING_SECRET_KEY, webhookSecret: billingSchema.STRIPE_BILLING_WEBHOOK_SECRET })
    .safeParse({ secretKey: source.STRIPE_BILLING_SECRET_KEY || undefined, webhookSecret: source.STRIPE_BILLING_WEBHOOK_SECRET || undefined });
  return parsed.success && parsed.data.secretKey && parsed.data.webhookSecret ? { secretKey: parsed.data.secretKey, webhookSecret: parsed.data.webhookSecret } : null;
}
