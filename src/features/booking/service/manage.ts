import type { PaymentMethod } from '../model';
import type { CancellationPolicy } from '@/features/rates';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq } from 'drizzle-orm';
import { stayTotalIn } from '@/features/rates';
import { cancellationFee, cancelReservation, HOLD_RELEASED, releaseHold } from '@/features/reservations';
import { guest, property, ratePlan, reservation, reservationNight, roomType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { propertyActor } from '../context';
import { paymentOptions, payStay } from './checkout';
import { openIntentOf, paidOnlineMinor } from './settle';
import 'server-only';

// The guest's own page for a website booking (Unit 10.3, FR-22.3), reached by its signed link: what was
// booked and paid, a payment to finish while the hold stands, and cancelling within the plan's policy.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/** The reason recorded when the guest cancels on the website. */
const GUEST_CANCELLED = 'Cancelled by the guest on the website';

export type BookingView = {
  reservationId: string;
  version: number;
  confirmationNo: string;
  /** `held`: waiting for the online payment; `released`: the hold ended unpaid. */
  status: 'held' | 'confirmed' | 'released' | 'cancelled' | 'checked_in' | 'checked_out' | 'no_show';
  holdExpiresAt: string | null;
  arrival: string;
  departure: string;
  nights: number;
  adults: number;
  children: number;
  roomTypeId: string;
  roomName: string;
  planName: string;
  mealPlan: 'EP' | 'CP' | 'MAP' | 'AP';
  guestName: string;
  email: string | null;
  requests: string | null;
  language: 'en' | 'ne';
  currency: string;
  totalMinor: string;
  taxInclusive: boolean;
  paidMinor: string;
  feeMinor: string | null;
  policy: CancellationPolicy;
  /** Cancelling now: allowed, its fee, until when it is free, and the fee after that. Null when it can't be cancelled here. */
  cancel: { feeMinor: string; freeUntil: string | null; feeAfterMinor: string } | null;
  /** An online payment still open: its page or QR code. */
  payment: { provider: 'khalti' | 'fonepay' | 'stripe' | 'razorpay' | 'fake'; paymentUrl: string | null; qrPayload: string | null; expiresAt: string | null } | null;
  /** Ways to pay again while the booking is held. */
  payWith: Array<Exclude<PaymentMethod, 'hotel'>>;
  checkinTime: string;
  checkoutTime: string;
  timezone: string;
};

/** The booking as its guest sees it, or null when it isn't a website booking of this property. */
export async function bookingViewIn(tx: DbExecutor, scope: Scope, reservationId: string, now: Date = new Date()): Promise<BookingView | null> {
  const [row] = await tx
    .select({
      r: reservation,
      roomName: roomType.name,
      planName: ratePlan.name,
      mealPlan: ratePlan.mealPlan,
      policy: ratePlan.cancellationPolicy,
      firstName: guest.firstName,
      lastName: guest.lastName,
      email: guest.email,
      currency: property.currency,
      timezone: property.timezone,
      businessDate: property.currentBusinessDate,
      checkinTime: property.checkinTime,
      checkoutTime: property.checkoutTime,
    })
    .from(reservation)
    .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
    .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .innerJoin(property, eq(property.id, reservation.propertyId))
    .where(and(eq(reservation.orgId, scope.orgId), eq(reservation.propertyId, scope.propertyId), eq(reservation.id, reservationId)));
  if (!row || row.r.source !== 'direct' || row.r.contactLanguage === null) {
    return null;
  }
  const r = row.r;
  const nights = await tx
    .select({ night: reservationNight.stayDate, amountMinor: reservationNight.amountMinor })
    .from(reservationNight)
    .where(and(eq(reservationNight.orgId, scope.orgId), eq(reservationNight.reservationId, r.id)))
    .orderBy(asc(reservationNight.stayDate));
  const total = await stayTotalIn(tx, { ...scope, currency: row.currency }, { ratePlanId: r.ratePlanId, persons: r.adults + r.children, nights });
  const held = r.status === 'confirmed' && r.holdExpiresAt !== null;
  const status: BookingView['status'] = held ? 'held' : r.status === 'cancelled' && r.cancelReason === HOLD_RELEASED ? 'released' : r.status;
  const cancellable = r.status === 'confirmed' && r.arrival >= row.businessDate;
  const feeAt = (at: Date) => cancellationFee({ policy: row.policy, nights, arrival: r.arrival, timeZone: row.timezone, now: at, kind: 'cancel' });
  const fee = cancellable && !held ? feeAt(now) : null;
  const feeAfter = fee ? (fee.free && fee.freeUntil ? feeAt(fee.freeUntil).feeMinor : fee.feeMinor) : 0n;
  const open = held ? await openIntentOf(tx, scope, r.id) : null;
  const payWith = held ? (await paymentOptions(tx, { ...scope, currency: row.currency })).filter((m): m is Exclude<PaymentMethod, 'hotel'> => m !== 'hotel') : [];
  return {
    reservationId: r.id,
    version: r.version,
    confirmationNo: r.confirmationNo,
    status,
    holdExpiresAt: r.holdExpiresAt?.toISOString() ?? null,
    arrival: r.arrival,
    departure: r.departure,
    nights: nights.length,
    adults: r.adults,
    children: r.children,
    roomTypeId: r.roomTypeId,
    roomName: row.roomName,
    planName: row.planName,
    mealPlan: row.mealPlan,
    guestName: `${row.firstName} ${row.lastName}`.trim(),
    email: row.email,
    requests: r.specialRequests,
    language: r.contactLanguage as 'en' | 'ne',
    currency: row.currency,
    totalMinor: total.totalMinor.toString(),
    taxInclusive: total.taxInclusive,
    paidMinor: (await paidOnlineMinor(tx, scope, r.id)).toString(),
    feeMinor: r.cancellationFeeMinor?.toString() ?? null,
    policy: row.policy,
    // A held booking is cancelled without a fee: nothing was paid
    cancel: held && cancellable
      ? { feeMinor: '0', freeUntil: null, feeAfterMinor: '0' }
      : fee ? { feeMinor: fee.feeMinor.toString(), freeUntil: fee.free ? fee.freeUntil!.toISOString() : null, feeAfterMinor: feeAfter.toString() } : null,
    payment: open ? { provider: open.provider, paymentUrl: open.paymentUrl, qrPayload: open.qrPayload, expiresAt: open.expiresAt?.toISOString() ?? null } : null,
    payWith,
    // Stored as `14:00:00`; guests read `14:00`
    checkinTime: row.checkinTime.slice(0, 5),
    checkoutTime: row.checkoutTime.slice(0, 5),
    timezone: row.timezone,
  };
}

/**
 * The guest cancels on their booking's page, as the plan's policy allows: a booking still held is released
 * (nothing was paid, no fee); a confirmed one is cancelled with the policy's fee, and what was paid online
 * beyond the fee goes back through the gateway (`booking.refund`). Before arrival only.
 */
export async function cancelByGuest(ctx: TenantContext, tx: DbExecutor, reservationId: string, version: number, audit: Audit) {
  const view = await bookingViewIn(tx, ctx, reservationId);
  if (!view || !view.cancel) {
    throw new DomainError('CONFLICT', 'This booking can\'t be cancelled online.', { fieldErrors: { status: [view?.status ?? 'missing'] } });
  }
  if (view.version !== version) {
    throw new DomainError('VERSION_CONFLICT', 'This booking changed since you opened it.', { fieldErrors: { version: [String(view.version)] } });
  }
  if (view.status === 'held') {
    // Waiving the fee is a system act; the audit still names the guest
    await releaseHold(await propertyActor(tx, ctx, 'system', ctx.requestId), tx, reservationId, audit, GUEST_CANCELLED);
    return { status: 'released' as const, feeMinor: '0' };
  }
  const ended = await cancelReservation(ctx, tx, { id: reservationId, version, waiveFee: false, reason: GUEST_CANCELLED }, audit);
  if (BigInt(view.paidMinor) > 0n) {
    await emit(tx, 'booking.refund', { propertyId: ctx.propertyId, reservationId, reason: 'guest_cancelled' }, { dedupeKey: `${reservationId}:cancelled` });
  }
  return { status: 'cancelled' as const, feeMinor: ended.feeMinor };
}

/** Opens a new online payment for a held booking (the first one failed or was abandoned), until the hold ends. */
export async function payAgain(ctx: TenantContext, tx: DbExecutor, reservationId: string, provider: 'khalti' | 'fonepay' | 'stripe' | 'razorpay' | 'fake', audit: Audit, deps: { now?: Date; http?: typeof fetch; appOrigin: string; siteOrigin: string; returnUrl: string }) {
  const view = await bookingViewIn(tx, ctx, reservationId);
  const now = deps.now ?? new Date();
  if (!view || view.status !== 'held' || new Date(view.holdExpiresAt!) <= now) {
    throw new DomainError('CONFLICT', 'This booking isn\'t waiting for a payment.', { fieldErrors: { status: [view?.status ?? 'missing'] } });
  }
  if (!view.payWith.includes(provider)) {
    throw new DomainError('VALIDATION_ERROR', 'This way of paying isn\'t offered.', { fieldErrors: { payment: ['unavailable'] } });
  }
  const due = BigInt(view.totalMinor) - BigInt(view.paidMinor);
  if (due <= 0n) {
    throw new DomainError('CONFLICT', 'This booking is already paid.', { fieldErrors: { status: ['paid'] } });
  }
  const intent = await payStay(ctx, tx, { reservationId, confirmationNo: view.confirmationNo, provider, amountMinor: due, returnUrl: deps.returnUrl }, audit, deps);
  return { next: intent.paymentUrl ?? deps.returnUrl };
}
