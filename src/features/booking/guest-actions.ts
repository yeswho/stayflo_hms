'use server';

import type { GuestActor } from '@/server/audit';
import { headers } from 'next/headers';
import { resolveSite } from '@/features/website/server';
import { Env } from '@/libs/Env';
import { publicOrigin } from '@/libs/SiteHost';
import { DomainError } from '@/server/errors';
import { guestAction } from '@/server/guest-action';
import { clientKey, rateLimit } from '@/server/rateLimit';
import { getBaseUrl } from '@/utils/Helpers';
import { propertyActor, WEB_GUEST } from './context';
import { readBookingToken } from './link';
import { CancelBookingInput, CheckoutInput, CheckPaymentInput, PayBookingInput } from './model';
import { bookingPath, checkout } from './service/checkout';
import { bookingViewIn, cancelByGuest, payAgain } from './service/manage';
import { checkBookingPayments } from './service/settle';

// Booking on a hotel's website (Unit 10.3, ADR-026 and ADR-031): no account. The checkout's token is the
// site's address; the booking page's is `<address>/<signed link>`. Each call is rate limited per address
// and audited with actor `guest` as `guest:web`.

type SiteGuest = GuestActor & { slug: string; origin: string };
type BookingGuest = SiteGuest & { reservationId: string; link: string };

/** Checkouts per address in 10 minutes; booking-page calls per address in 10 minutes. */
const CHECKOUT_LIMIT = { name: 'site-checkout', max: 10, windowSeconds: 600 };
const BOOKING_LIMIT = { name: 'site-booking', max: 30, windowSeconds: 600 };

const unavailable = () => new DomainError('NOT_FOUND', 'Booking isn\'t available on this site.', { fieldErrors: { token: ['unavailable'] } });

async function siteGuest(slug: string, limit: typeof CHECKOUT_LIMIT): Promise<SiteGuest> {
  const domain = Env.SITE_DOMAIN;
  const ref = domain ? await resolveSite(slug) : null;
  if (!ref || !domain) {
    throw unavailable();
  }
  const outcome = await rateLimit(limit, clientKey(await headers()));
  if (!outcome.ok) {
    throw new DomainError('RATE_LIMITED', 'Too many tries. Please wait and try again.', { fieldErrors: { retryAfter: [String(outcome.retryAfter)] } });
  }
  return { orgId: ref.orgId, propertyId: ref.propertyId, userId: WEB_GUEST, requestId: crypto.randomUUID(), slug: ref.slug, origin: publicOrigin(ref, domain) };
}

const resolveCheckout = (call: { token: string }) => siteGuest(call.token, CHECKOUT_LIMIT);

async function resolveBooking(call: { token: string }): Promise<BookingGuest> {
  const [slug, link, ...rest] = call.token.split('/');
  if (!slug || !link || rest.length > 0) {
    throw unavailable();
  }
  const guest = await siteGuest(slug, BOOKING_LIMIT);
  const reservationId = readBookingToken(guest, link);
  if (!reservationId) {
    throw new DomainError('NOT_FOUND', 'This booking link isn\'t valid.', { fieldErrors: { token: ['invalid'] } });
  }
  return { ...guest, reservationId, link };
}

/** Books the stay; the browser then goes to `next`: the gateway's page, or the booking's own page. */
export const startWebsiteBooking = guestAction(
  { name: 'website_booking.checkout', input: CheckoutInput, idempotent: true, resolve: resolveCheckout },
  async ({ ctx, tx, input, audit }) => {
    const actor = await propertyActor(tx, ctx, 'guest', ctx.requestId);
    const booked = await checkout(actor, tx, input, audit, { appOrigin: getBaseUrl(), siteOrigin: ctx.origin });
    return { confirmationNo: booked.confirmationNo, next: booked.next };
  },
);

/** Cancels the booking as its plan's policy allows; what was paid beyond the fee is refunded. */
export const cancelWebsiteBooking = guestAction(
  { name: 'website_booking.cancel', input: CancelBookingInput, resolve: resolveBooking },
  async ({ ctx, tx, input, audit }) => {
    const actor = await propertyActor(tx, ctx, 'guest', ctx.requestId);
    return cancelByGuest(actor, tx, ctx.reservationId, input.version, audit);
  },
);

/** A new online payment for a booking still held (the first one failed or was left). */
export const payWebsiteBooking = guestAction(
  { name: 'website_booking.pay', input: PayBookingInput, resolve: resolveBooking },
  async ({ ctx, tx, input, audit }) => {
    const actor = await propertyActor(tx, ctx, 'guest', ctx.requestId);
    const view = await bookingViewIn(tx, ctx, ctx.reservationId);
    const returnUrl = new URL(bookingPath(view?.language ?? 'en', ctx.link), ctx.origin).toString();
    return payAgain(actor, tx, ctx.reservationId, input.payment, audit, { appOrigin: getBaseUrl(), siteOrigin: ctx.origin, returnUrl });
  },
);

/** Asks the gateway whether the booking's payment went through, and confirms it if so. */
export const checkWebsitePayment = guestAction(
  { name: 'website_booking.check_payment', input: CheckPaymentInput, resolve: resolveBooking },
  async ({ ctx, tx, audit }) => {
    const actor = await propertyActor(tx, ctx, 'guest', ctx.requestId);
    const result = await checkBookingPayments(actor, tx, ctx.reservationId, audit);
    await audit({ action: 'website_booking.check_payment', entityType: 'reservation', entityId: ctx.reservationId, after: result });
    return result;
  },
);
