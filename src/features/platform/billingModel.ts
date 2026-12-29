import type { Tone } from '@/components/statusTones';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import * as z from 'zod';

// The tenant billing page (/dashboard/billing, FR-16.3): plain JSON from the server to the page. Amounts are
// minor-unit strings (JSON has no bigint); dates are AD `YYYY-MM-DD` in Nepal time.

/** Nepal time: StayFlo bills Nepali groups, and a trial or period ends on a Nepali date. */
export const BILLING_TIME_ZONE = 'Asia/Kathmandu';

export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled';

export const SUBSCRIPTION_TONE: Record<SubscriptionStatus, Tone> = {
  trialing: 'info',
  active: 'ok',
  past_due: 'warn',
  cancelled: 'neutral',
};

export type PlanView = {
  code: string;
  name: string;
  maxProperties: number | null;
  maxRooms: number | null;
  priceMinor: string;
  currency: string;
};

export type Meter = { used: number; max: number | null };

/**
 * How a group changes plan or pays (ADR-016, ADR-040): Nepali groups (and every group while StayFlo's
 * Stripe isn't set up) write to StayFlo; groups abroad subscribe on Stripe, then manage it in Stripe's portal.
 */
export type UpgradePath
  = | { kind: 'contact'; email: string; methods: readonly ('bank_transfer' | 'fonepay')[] }
    | { kind: 'stripe'; subscribed: boolean; email: string };

export type BillingView = {
  orgName: string;
  fiscalCalendar: FiscalCalendar;
  today: string;
  /** Null only for a group created before plans existed and not yet backfilled. */
  subscription: { planCode: string; status: SubscriptionStatus; periodEnd: string; provider: 'manual' | 'stripe' } | null;
  usage: { properties: Meter; rooms: Meter };
  plans: PlanView[];
  upgrade: UpgradePath;
};

/**
 * At the limit is a state, amber (nothing more can be added); past it, red: a group moved to a smaller plan
 * holds more than it allows (DESIGN.md: red is for what needs correcting).
 */
export function meterTone(meter: Meter): Tone {
  if (meter.max === null || meter.used < meter.max) {
    return 'neutral';
  }
  return meter.used === meter.max ? 'warn' : 'danger';
}

/** Subscribe through Stripe (Unit 12.4): the plan the owner chose on the billing page. */
export const BillingCheckoutInput = z.object({ planCode: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/) });
export const BillingPortalInput = z.object({});
