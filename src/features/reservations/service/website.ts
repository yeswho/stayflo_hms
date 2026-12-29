import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { reservation, reservationNight } from '../schema';
import { cancelReservation } from './change';
import { queueBookingEmail } from './emails';
import { adjustInventory } from './inventory';
import 'server-only';

// Bookings made on the hotel's website (Unit 10.3, ARCHITECTURE §7.6). Checkout books a real reservation
// (source `direct`) through createReservation, so the room is sold and the OTAs see it at once; while its
// online payment is outstanding it carries `hold_expires_at`. The payment confirms it; otherwise the hold is
// released (an ordinary cancellation, fee waived). A payment that arrives after the release books the same
// nights again when they are still free.

type Audit = (entry: AuditEntry) => Promise<void>;

/** Why a hold is released, as the reservation's cancel reason. */
export const HOLD_RELEASED = 'Website payment not completed';

/** Records the guest's language for their emails and, when paying online, the hold's end. */
export async function markWebsiteBooking(tx: DbExecutor, ctx: TenantContext, id: string, booking: { language: 'en' | 'ne'; holdExpiresAt: Date | null }) {
  await tx
    .update(reservation)
    .set({ contactLanguage: booking.language, holdExpiresAt: booking.holdExpiresAt })
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)));
}

/**
 * The payment arrived while the hold stood: the booking is guaranteed by the deposit and the hold ends.
 * False when there is no hold to confirm (already confirmed, or released).
 */
export async function confirmHold(tx: DbExecutor, ctx: TenantContext, id: string, audit: Audit) {
  const [row] = await tx
    .update(reservation)
    .set({ holdExpiresAt: null, guarantee: 'deposit', version: sql`${reservation.version} + 1` })
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id), isNotNull(reservation.holdExpiresAt), eq(reservation.status, 'confirmed')))
    .returning({ id: reservation.id });
  if (!row) {
    return false;
  }
  await audit({ action: 'reservation.hold_confirm', entityType: 'reservation', entityId: id, before: { guarantee: 'none' }, after: { guarantee: 'deposit' } });
  await queueBookingEmail(tx, ctx, id, 'booking_confirmed', 'confirmed');
  return true;
}

/**
 * Ends a hold whose payment didn't arrive: cancels the reservation with the fee waived, so its rooms go
 * back on sale. The hold time stays on the row as the mark of a released hold. False when it wasn't held.
 * `reason` other than HOLD_RELEASED (the guest cancelled it) keeps a late payment from booking it again:
 * that payment is refunded instead.
 */
export async function releaseHold(ctx: TenantContext, tx: DbExecutor, id: string, audit: Audit, reason: string = HOLD_RELEASED) {
  const [row] = await tx
    .select({ version: reservation.version, status: reservation.status, holdExpiresAt: reservation.holdExpiresAt })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)))
    .for('update');
  if (!row || row.status !== 'confirmed' || !row.holdExpiresAt) {
    return false;
  }
  await cancelReservation(ctx, tx, { id, version: row.version, waiveFee: true, reason }, audit);
  return true;
}

/**
 * A payment arrived for a released hold: sells the same nights again, at the prices the guest paid, and
 * confirms the booking. NO_AVAILABILITY when a night has gone; CONFLICT when it isn't a released hold or
 * the arrival has passed. Run it in a savepoint: a refusal leaves the caller free to refund instead.
 */
export async function rebookReleasedHold(ctx: TenantContext, tx: DbExecutor, id: string, audit: Audit) {
  const [row] = await tx
    .select()
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)))
    .for('update');
  if (!row || row.status !== 'cancelled' || !row.holdExpiresAt || row.cancelReason !== HOLD_RELEASED) {
    throw new DomainError('CONFLICT', 'Only a released website hold can be booked again.', { fieldErrors: { status: [row?.status ?? 'missing'] } });
  }
  if (row.arrival < ctx.businessDate) {
    throw new DomainError('CONFLICT', 'The arrival has passed.', { fieldErrors: { arrival: ['past'] } });
  }
  const nights = await tx
    .select({ night: reservationNight.stayDate })
    .from(reservationNight)
    .where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, id)))
    .orderBy(asc(reservationNight.stayDate));
  await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: nights.map(n => n.night), release: [] }]);
  const [updated] = await tx
    .update(reservation)
    .set({ status: 'confirmed', cancelledAt: null, cancelReason: null, cancellationFeeMinor: null, holdExpiresAt: null, guarantee: 'deposit', version: sql`${reservation.version} + 1` })
    .where(eq(reservation.id, id))
    .returning({ version: reservation.version });
  await audit({ action: 'reservation.hold_rebook', entityType: 'reservation', entityId: id, before: { status: 'cancelled' }, after: { status: 'confirmed', guarantee: 'deposit' }, reason: 'Payment arrived after the hold ended' });
  await queueBookingEmail(tx, ctx, id, 'booking_confirmed', 'confirmed');
  return { id, version: updated!.version };
}
