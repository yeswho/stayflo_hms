import type { CheckoutData, PaymentMethod } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, sql } from 'drizzle-orm';
import { createGuest, ImportedGuestInput } from '@/features/guests/server';
import { onlineGateways, requestPayment } from '@/features/payments';
import { availabilityIn } from '@/features/rates';
import { createReservation, markWebsiteBooking, queueBookingEmail } from '@/features/reservations';
import { folio, guest, website } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toDecimalString } from '@/utils/money';
import { bookingToken } from '../link';
import { HOLD_MINUTES } from '../model';
import 'server-only';

// Checkout on the hotel's website (Unit 10.3, FR-22.3, ARCHITECTURE §7.6), in one transaction: check the
// plan is sold online and the payment method offered → find or create the guest → book through
// createReservation (source `direct`, the room sold, the OTAs told) → either confirm it (pay at the hotel)
// or hold it for 15 minutes and open the gateway payment for the stay's total.

type Audit = (entry: AuditEntry) => Promise<void>;
type Deps = { now?: Date; http?: typeof fetch; appOrigin: string; siteOrigin: string };

/** How a guest can pay on the site: at the hotel when the property allows it, and the gateways that are ready. */
export async function paymentOptions(tx: DbExecutor, scope: { orgId: string; propertyId: string; currency: string }): Promise<PaymentMethod[]> {
  const [site] = await tx
    .select({ payAtHotel: website.payAtHotel })
    .from(website)
    .where(and(eq(website.orgId, scope.orgId), eq(website.propertyId, scope.propertyId)));
  const gateways = await onlineGateways(tx, scope, scope.currency);
  return [...gateways, ...(site?.payAtHotel ? ['hotel' as const] : [])];
}

/** The booking's own page on the site, in the guest's language. */
export const bookingPath = (language: 'en' | 'ne', token: string) => `${language === 'ne' ? '/ne' : ''}/booking/${token}`;

/**
 * The booker's guest profile: the one with this email and last name in the group (case aside), else a new
 * one. Matching both keeps a stranger's typo from landing on someone else's profile.
 */
async function guestFor(ctx: TenantContext, tx: DbExecutor, input: CheckoutData, audit: Audit) {
  const [match] = await tx
    .select({ id: guest.id })
    .from(guest)
    .where(and(eq(guest.orgId, ctx.orgId), eq(guest.email, input.email), sql`lower(${guest.lastName}) = lower(${input.lastName})`))
    .orderBy(asc(guest.createdAt))
    .limit(1);
  if (match) {
    return match.id;
  }
  const profile = ImportedGuestInput.parse({
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone.replaceAll(/[\s-]/g, ''),
    nationality: '',
    idDocType: '',
    dob: '',
    address: { line: '', city: '', country: '' },
    company: '',
    notes: '',
    vip: false,
    marketingConsent: false,
    ignoreDuplicates: true,
  });
  const org = { scope: 'org' as const, orgId: ctx.orgId, userId: ctx.userId, orgRole: ctx.orgRole, impersonatorUserId: null, grants: [], requestId: ctx.requestId };
  return (await createGuest(org, tx, profile, audit)).id;
}

/**
 * Books the stay. Returns the booking's link token and where the guest goes next: the gateway's page,
 * or the booking's own page (paying at the hotel, or a QR code to scan there).
 */
export async function checkout(ctx: TenantContext, tx: DbExecutor, input: CheckoutData, audit: Audit, deps: Deps) {
  const options = await paymentOptions(tx, ctx);
  if (!options.includes(input.payment)) {
    throw new DomainError('VALIDATION_ERROR', 'This way of paying isn\'t offered.', { fieldErrors: { payment: ['unavailable'] } });
  }
  // The plan must still be sold on the website; createReservation checks everything else
  const { stay } = input;
  const found = await availabilityIn(tx, ctx, stay, { roomTypeId: stay.roomTypeId, ratePlanId: stay.ratePlanId }, { onlineOnly: true });
  const offer = found.ok ? found.types[0]?.plans[0] : undefined;
  if (!offer) {
    throw new DomainError('CONFLICT', 'This rate isn\'t sold online.', { fieldErrors: { ratePlanId: ['unavailable'] } });
  }
  if (!offer.quote.ok) {
    throw new DomainError('CONFLICT', 'This rate can\'t be booked for these dates.', { fieldErrors: { ratePlanId: ['restricted'], reasons: [...new Set(offer.quote.problems.map(p => p.reason))] } });
  }
  const totalMinor = offer.quote.totalMinor;

  const guestId = await guestFor(ctx, tx, input, audit);
  const booked = await createReservation(ctx, tx, {
    guestId,
    roomTypeId: stay.roomTypeId,
    ratePlanId: stay.ratePlanId,
    arrival: stay.arrival,
    departure: stay.departure,
    adults: stay.adults,
    children: stay.children,
    source: 'direct',
    guarantee: 'none',
    specialRequests: input.requests === '' ? null : input.requests,
    override: null,
  }, audit);
  const token = bookingToken(ctx, booked.id);
  if (!token) {
    throw new DomainError('CONFLICT', 'Online booking isn\'t configured on the server.', { fieldErrors: { payment: ['not_configured'] } });
  }
  const page = new URL(bookingPath(input.language, token), deps.siteOrigin).toString();

  const online = input.payment !== 'hotel';
  const now = deps.now ?? new Date();
  const holdExpiresAt = online ? new Date(now.getTime() + HOLD_MINUTES * 60_000) : null;
  await markWebsiteBooking(tx, ctx, booked.id, { language: input.language, holdExpiresAt });
  await audit({
    action: 'website.booking',
    entityType: 'reservation',
    entityId: booked.id,
    after: { confirmationNo: booked.confirmationNo, payment: input.payment, total: toDecimalString(totalMinor, ctx.currency), holdExpiresAt: holdExpiresAt?.toISOString() ?? null, language: input.language },
  });

  if (input.payment === 'hotel') {
    await queueBookingEmail(tx, ctx, booked.id, 'booking_confirmed', 'confirmed');
    return { reservationId: booked.id, confirmationNo: booked.confirmationNo, token, next: page };
  }
  // The hold ends by itself unless the payment arrives first
  await emit(tx, 'booking.hold_expired', { propertyId: ctx.propertyId, reservationId: booked.id }, { delayMs: HOLD_MINUTES * 60_000, dedupeKey: booked.id });
  const intent = await payStay(ctx, tx, { reservationId: booked.id, confirmationNo: booked.confirmationNo, provider: input.payment, amountMinor: totalMinor, returnUrl: page }, audit, deps);
  return { reservationId: booked.id, confirmationNo: booked.confirmationNo, token, next: intent.paymentUrl ?? page };
}

/** Opens a gateway payment for a booking on its folio's first window, coming back to its page. */
export async function payStay(
  ctx: TenantContext,
  tx: DbExecutor,
  input: { reservationId: string; confirmationNo: string; provider: 'khalti' | 'fonepay' | 'stripe' | 'razorpay' | 'fake'; amountMinor: bigint; returnUrl: string },
  audit: Audit,
  deps: Deps,
) {
  const [window] = await tx
    .select({ id: folio.id })
    .from(folio)
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.reservationId, input.reservationId), eq(folio.windowNo, 1)));
  return requestPayment(ctx, tx, {
    folioId: window!.id,
    provider: input.provider,
    amountMinor: input.amountMinor,
    returnUrl: input.returnUrl,
    orderName: `${ctx.propertyName} · ${input.confirmationNo}`,
  }, audit, { origin: deps.appOrigin, http: deps.http });
}
