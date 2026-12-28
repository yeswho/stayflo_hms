import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';
import { ProviderError, refundViaGateway, settleIntent } from '@/features/payments';
import { stayTotalIn } from '@/features/rates';
import { confirmHold, HOLD_RELEASED, rebookReleasedHold, releaseHold } from '@/features/reservations';
import { folio, payment, paymentIntent, reservation, reservationNight } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError, translatePgError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toDecimalString } from '@/utils/money';
import { propertyActor } from '../context';
import 'server-only';

// What happens to a website booking after checkout (Unit 10.3, ARCHITECTURE §7.6): the payment confirms its
// hold; the hold's end releases it unless the payment arrived in time; a payment that arrives after the
// release books the nights again or is refunded; money no longer owed goes back through the gateway.
// Each step is idempotent: run twice, it finds nothing left to do.

type Scope = { orgId: string; propertyId: string };
type Deps = { now?: Date; http?: typeof fetch };

const systemAudit = (tx: DbExecutor, scope: Scope) => (entry: Parameters<typeof recordSystemAudit>[2]) => recordSystemAudit(tx, scope, entry);

/** The reservation's folio windows and the gateway intents opened on them, newest first. */
async function intentsOf(tx: DbExecutor, scope: Scope, reservationId: string) {
  const windows = await tx.select({ id: folio.id }).from(folio).where(and(eq(folio.orgId, scope.orgId), eq(folio.reservationId, reservationId)));
  if (windows.length === 0) {
    return [];
  }
  return tx
    .select({ id: paymentIntent.id, status: paymentIntent.status })
    .from(paymentIntent)
    .where(and(eq(paymentIntent.orgId, scope.orgId), inArray(paymentIntent.folioId, windows.map(w => w.id))))
    .orderBy(desc(paymentIntent.createdAt));
}

/**
 * Asks the gateway about every intent of the booking still waiting, and confirms the hold if one was paid.
 * The guest's "Check payment" and the hold's end both start here. A gateway that can't be reached leaves
 * the intent waiting (the poll job asks again).
 */
export async function checkBookingPayments(ctx: TenantContext, tx: DbExecutor, reservationId: string, audit: Parameters<typeof confirmHold>[3], deps: Deps = {}) {
  let paid = false;
  for (const intent of await intentsOf(tx, ctx, reservationId)) {
    if (intent.status === 'succeeded') {
      paid = true;
    } else if (intent.status === 'pending') {
      const settled = await settleIntent(tx, ctx, intent.id, deps).catch((error: unknown) => {
        if (error instanceof ProviderError) {
          return null;
        }
        throw error;
      });
      paid ||= settled?.status === 'succeeded';
    }
  }
  const confirmed = paid && await confirmHold(tx, ctx, reservationId, audit);
  return { paid, confirmed };
}

/**
 * `booking.hold_expired`: unless the payment arrived (asked of the gateway now), cancels the reservation
 * with the fee waived and puts its rooms back on sale. A hold not yet due is looked at again when it is.
 */
export async function expireHold(tx: DbExecutor, scope: Scope, reservationId: string, deps: Deps = {}) {
  const [row] = await tx
    .select({ status: reservation.status, holdExpiresAt: reservation.holdExpiresAt })
    .from(reservation)
    .where(and(eq(reservation.orgId, scope.orgId), eq(reservation.id, reservationId)));
  if (!row || row.status !== 'confirmed' || !row.holdExpiresAt) {
    return { outcome: 'not_held' as const };
  }
  const now = deps.now ?? new Date();
  if (row.holdExpiresAt > now) {
    await emit(tx, 'booking.hold_expired', { propertyId: scope.propertyId, reservationId }, { orgId: scope.orgId, delayMs: row.holdExpiresAt.getTime() - now.getTime(), dedupeKey: `${reservationId}:${row.holdExpiresAt.toISOString()}` });
    return { outcome: 'not_due' as const };
  }
  const ctx = await propertyActor(tx, scope, 'system');
  const audit = systemAudit(tx, scope);
  const checked = await checkBookingPayments(ctx, tx, reservationId, audit, deps);
  if (checked.confirmed) {
    return { outcome: 'confirmed' as const };
  }
  return { outcome: await releaseHold(ctx, tx, reservationId, audit) ? 'released' as const : 'not_held' as const };
}

/**
 * `payment.settled`: a paid intent confirms its booking's hold. Paid after the hold was released, the same
 * nights are booked again if they are still free, else the money goes back (`booking.refund`). A failed or
 * expired payment changes nothing: the guest may still pay again until the hold ends.
 */
export async function onPaymentSettled(tx: DbExecutor, scope: Scope, intentId: string, status: 'succeeded' | 'failed' | 'expired') {
  const [row] = await tx
    .select({ id: reservation.id, source: reservation.source, status: reservation.status, holdExpiresAt: reservation.holdExpiresAt, cancelReason: reservation.cancelReason, contactLanguage: reservation.contactLanguage })
    .from(paymentIntent)
    .innerJoin(folio, eq(folio.id, paymentIntent.folioId))
    .innerJoin(reservation, eq(reservation.id, folio.reservationId))
    .where(and(eq(paymentIntent.orgId, scope.orgId), eq(paymentIntent.id, intentId)));
  if (!row || row.source !== 'direct' || row.contactLanguage === null) {
    return { outcome: 'not_a_website_booking' as const };
  }
  if (status !== 'succeeded') {
    return { outcome: 'waiting' as const };
  }
  const ctx = await propertyActor(tx, scope, 'system');
  const audit = systemAudit(tx, scope);
  if (await confirmHold(tx, ctx, row.id, audit)) {
    return { outcome: 'confirmed' as const };
  }
  if (row.status === 'cancelled' && row.holdExpiresAt && row.cancelReason === HOLD_RELEASED) {
    try {
      // A savepoint: a refusal (the room has gone) leaves this transaction usable for the refund
      await tx.transaction(sp => rebookReleasedHold(ctx, sp, row.id, audit));
      return { outcome: 'rebooked' as const };
    } catch (error) {
      if (!(error instanceof DomainError) && translatePgError(error)?.code !== 'NO_AVAILABILITY') {
        throw error;
      }
      await emit(tx, 'booking.refund', { propertyId: scope.propertyId, reservationId: row.id, reason: 'hold_lost' }, { orgId: scope.orgId, dedupeKey: `${row.id}:${intentId}` });
      return { outcome: 'refunding' as const };
    }
  }
  // Already confirmed (this payment seen before), or paid twice, or paid for a booking cancelled meanwhile:
  // only what isn't owed goes back
  if (await paidOnlineMinor(tx, scope, row.id) <= await owedMinor(tx, ctx, row.id)) {
    return { outcome: 'already_confirmed' as const };
  }
  await emit(tx, 'booking.refund', { propertyId: scope.propertyId, reservationId: row.id, reason: row.status === 'cancelled' ? 'guest_cancelled' : 'hold_lost' }, { orgId: scope.orgId, dedupeKey: `${row.id}:${intentId}` });
  return { outcome: 'refunding' as const };
}

/** What the booking still owes the hotel: the stay with its taxes, the fee once cancelled, nothing when released. */
async function owedMinor(tx: DbExecutor, ctx: TenantContext, reservationId: string) {
  const [row] = await tx.select().from(reservation).where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.id, reservationId)));
  if (!row) {
    return 0n;
  }
  if (row.status === 'cancelled' || row.status === 'no_show') {
    return row.cancellationFeeMinor ?? 0n;
  }
  const nights = await tx
    .select({ night: reservationNight.stayDate, amountMinor: reservationNight.amountMinor })
    .from(reservationNight)
    .where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, reservationId)));
  return (await stayTotalIn(tx, ctx, { ratePlanId: row.ratePlanId, persons: row.adults + row.children, nights })).totalMinor;
}

/** Gateway payments on the booking's folios, newest first, with what is left of each after its refunds. */
async function gatewayPayments(tx: DbExecutor, scope: Scope, reservationId: string) {
  const rows = await tx
    .select({ id: payment.id, folioId: payment.folioId, kind: payment.kind, amountMinor: payment.amountMinor, refundsPaymentId: payment.refundsPaymentId, intentId: payment.paymentIntentId, createdAt: payment.createdAt })
    .from(payment)
    .innerJoin(folio, eq(folio.id, payment.folioId))
    .where(and(eq(payment.orgId, scope.orgId), eq(folio.reservationId, reservationId)));
  return rows
    .filter(row => row.kind === 'payment' && row.intentId !== null)
    .map(row => ({ ...row, leftMinor: row.amountMinor - rows.filter(r => r.kind === 'refund' && r.refundsPaymentId === row.id).reduce((sum, r) => sum + r.amountMinor, 0n) }))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** What the guest has paid online for the booking, net of refunds. */
export async function paidOnlineMinor(tx: DbExecutor, scope: Scope, reservationId: string) {
  return (await gatewayPayments(tx, scope, reservationId)).reduce((sum, p) => sum + p.leftMinor, 0n);
}

/**
 * `booking.refund`: pays back through the gateway what the guest paid beyond what the booking owes. A
 * gateway that can't refund (or refuses) leaves the rest to a person: the general managers are told.
 * An unreachable gateway throws, so the job retries.
 */
export async function refundBooking(tx: DbExecutor, scope: Scope, reservationId: string, reason: 'guest_cancelled' | 'hold_lost', deps: Deps = {}) {
  const ctx = await propertyActor(tx, scope, 'system');
  const audit = systemAudit(tx, scope);
  const payments = await gatewayPayments(tx, scope, reservationId);
  let excess = payments.reduce((sum, p) => sum + p.leftMinor, 0n) - await owedMinor(tx, ctx, reservationId);
  const refunded: string[] = [];
  for (const paid of payments) {
    if (excess <= 0n) {
      break;
    }
    const amountMinor = paid.leftMinor < excess ? paid.leftMinor : excess;
    if (amountMinor <= 0n) {
      continue;
    }
    try {
      await tx.transaction(sp => refundViaGateway(ctx, sp, {
        folioId: paid.folioId,
        paymentId: paid.id,
        amount: toDecimalString(amountMinor, ctx.currency),
        reason: reason === 'guest_cancelled' ? 'Cancelled on the website' : 'Payment arrived after the room was released',
      }, audit, deps));
    } catch (error) {
      // An unreachable gateway is retried by the job; a refusal (or no refunds at all) needs a person
      if (!(error instanceof DomainError) || error.fieldErrors?.provider?.[0] === 'unavailable') {
        throw error;
      }
      const [row] = await tx.select({ confirmationNo: reservation.confirmationNo }).from(reservation).where(eq(reservation.id, reservationId));
      await emit(tx, 'notification', {
        propertyId: scope.propertyId,
        kind: reason === 'hold_lost' ? 'booking_payment_unmatched' : 'booking_refund_due',
        audience: 'general_manager',
        refId: reservationId,
        since: new Date().toISOString(),
        detail: { confirmationNo: row?.confirmationNo ?? null, amount: toDecimalString(excess, ctx.currency), currency: ctx.currency },
      }, { orgId: scope.orgId, dedupeKey: `refund:${reservationId}:${paid.id}` });
      return { refunded, leftMinor: excess.toString(), needsPerson: true };
    }
    refunded.push(paid.id);
    excess -= amountMinor;
  }
  return { refunded, leftMinor: (excess > 0n ? excess : 0n).toString(), needsPerson: false };
}

/** Intents still open on a booking, for the guest's page (none once paid). */
export async function openIntentOf(tx: DbExecutor, scope: Scope, reservationId: string) {
  const windows = await tx.select({ id: folio.id }).from(folio).where(and(eq(folio.orgId, scope.orgId), eq(folio.reservationId, reservationId)));
  if (windows.length === 0) {
    return null;
  }
  const [open] = await tx
    .select({ id: paymentIntent.id, provider: paymentIntent.provider, paymentUrl: paymentIntent.paymentUrl, qrPayload: paymentIntent.qrPayload, amountMinor: paymentIntent.amountMinor, expiresAt: paymentIntent.expiresAt })
    .from(paymentIntent)
    .where(and(eq(paymentIntent.orgId, scope.orgId), inArray(paymentIntent.folioId, windows.map(w => w.id)), eq(paymentIntent.status, 'pending'), isNotNull(paymentIntent.providerRef)))
    .orderBy(desc(paymentIntent.createdAt))
    .limit(1);
  return open ?? null;
}
