import type { BookingStay, PaymentMethod } from './model';
import type { BookingView } from './service/manage';
import type { CancellationPolicy, QuoteScope } from '@/features/rates';
import type { SiteRef } from '@/features/website/server';
import { and, eq } from 'drizzle-orm';
import { availabilityIn } from '@/features/rates';
import { cancellationFee } from '@/features/reservations';
import { resolveSite } from '@/features/website/server';
import { loadKeyring } from '@/libs/KeyringEnv';
import { property, ratePlan } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { readBookingToken } from './link';
import { paymentOptions } from './service/checkout';
import { bookingViewIn } from './service/manage';
import 'server-only';

// What the website's booking pages show (Unit 10.3), read with no session: the site's address resolves the
// tenant (ADR-031), then one withTenant transaction reads the rest.

export type CheckoutOffer
  = | { ok: false; reason: 'unavailable' | 'sold_out' | 'restricted' }
    | {
      ok: true;
      roomName: string;
      planName: string;
      mealPlan: 'EP' | 'CP' | 'MAP' | 'AP';
      taxInclusive: boolean;
      currency: string;
      timezone: string;
      nights: { night: string; totalMinor: string }[];
      subtotalMinor: string;
      taxes: { name: string; amountMinor: string }[];
      totalMinor: string;
      policy: CancellationPolicy;
      /** Booked now: free to cancel until then (null: never free, or a fee from the start). */
      freeUntil: string | null;
      feeAfterMinor: string;
      payment: PaymentMethod[];
    };

/** The room and plan a guest picked, priced for their stay, with the ways they can pay; or why not. */
async function checkoutOfferIn(ref: SiteRef, stay: BookingStay, now: Date = new Date()): Promise<CheckoutOffer> {
  return withTenant(ref, async (tx) => {
    const [row] = await tx
      .select({ currency: property.currency, businessDate: property.currentBusinessDate, timezone: property.timezone, policy: ratePlan.cancellationPolicy })
      .from(property)
      .innerJoin(ratePlan, and(eq(ratePlan.propertyId, property.id), eq(ratePlan.id, stay.ratePlanId)))
      .where(and(eq(property.orgId, ref.orgId), eq(property.id, ref.propertyId)));
    if (!row) {
      return { ok: false, reason: 'unavailable' };
    }
    const scope: QuoteScope = { ...ref, currency: row.currency, businessDate: row.businessDate };
    const found = await availabilityIn(tx, scope, stay, { roomTypeId: stay.roomTypeId, ratePlanId: stay.ratePlanId }, { onlineOnly: true });
    const type = found.ok ? found.types[0] : undefined;
    const plan = type?.plans[0];
    if (!type || !plan) {
      return { ok: false, reason: 'unavailable' };
    }
    if (type.remaining <= 0) {
      return { ok: false, reason: 'sold_out' };
    }
    if (!plan.quote.ok) {
      return { ok: false, reason: 'restricted' };
    }
    const nights = plan.quote.nights.map(n => ({ amountMinor: n.totalMinor }));
    const fee = cancellationFee({ policy: row.policy, nights, arrival: stay.arrival, timeZone: row.timezone, now, kind: 'cancel' });
    const after = fee.free
      ? cancellationFee({ policy: row.policy, nights, arrival: stay.arrival, timeZone: row.timezone, now: fee.freeUntil!, kind: 'cancel' }).feeMinor
      : fee.feeMinor;
    return {
      ok: true,
      roomName: type.name,
      planName: plan.name,
      mealPlan: plan.mealPlan,
      taxInclusive: plan.taxInclusive,
      currency: row.currency,
      timezone: row.timezone,
      nights: plan.quote.nights.map(n => ({ night: n.night, totalMinor: n.totalMinor.toString() })),
      subtotalMinor: plan.quote.subtotalMinor.toString(),
      taxes: plan.quote.taxes.map(tax => ({ name: tax.name, amountMinor: tax.amountMinor.toString() })),
      totalMinor: plan.quote.totalMinor.toString(),
      policy: row.policy,
      freeUntil: fee.free ? fee.freeUntil!.toISOString() : null,
      feeAfterMinor: after.toString(),
      payment: await paymentOptions(tx, scope),
    };
  });
}

/** The checkout page's offer for a site address; null when the site doesn't exist or isn't published. */
export async function getCheckoutOffer(slug: string, stay: BookingStay): Promise<CheckoutOffer | null> {
  const ref = await resolveSite(slug);
  return ref ? checkoutOfferIn(ref, stay) : null;
}

/** A website booking by its signed link on this site; null for a wrong link or another hotel's booking. */
export async function getBookingByLink(slug: string, token: string): Promise<BookingView | null> {
  const ref = await resolveSite(slug);
  const reservationId = ref && readBookingToken(ref, token);
  if (!ref || !reservationId) {
    return null;
  }
  return withTenant(ref, tx => bookingViewIn(tx, ref, reservationId));
}

/**
 * Whether the site takes bookings: a way to pay (a ready gateway, or paying at the hotel) and the signing key
 * for the booking links. The dates-and-prices page shows Book only then.
 */
export async function siteTakesBookings(slug: string, currency: string): Promise<boolean> {
  const ref = loadKeyring() ? await resolveSite(slug) : null;
  if (!ref) {
    return false;
  }
  return withTenant(ref, async tx => (await paymentOptions(tx, { ...ref, currency })).length > 0);
}
