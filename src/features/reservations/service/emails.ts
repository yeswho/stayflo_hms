import type { DbExecutor } from '@/server/db';
import { emit } from '@/server/outbox';
import 'server-only';

// Guest emails about website bookings (Unit 10.3, ADR-032): queued in the business transaction, sent by the
// worker's `notification.email` job in the language the guest booked in.

/** Queues the guest's email about a website booking, once per `event` (ADR-032). */
export async function queueBookingEmail(tx: DbExecutor, scope: { orgId: string; propertyId: string }, reservationId: string, kind: 'booking_confirmed' | 'booking_modified' | 'booking_cancelled', event: string) {
  await emit(tx, 'notification.email', { propertyId: scope.propertyId, kind, reservationId, event }, { orgId: scope.orgId, dedupeKey: `${kind}:${reservationId}:${event}` });
}

/** Whether a reservation gets guest emails: booked on the website, and not a hold waiting for payment. */
export const emailsGuest = (row: { source: string; contactLanguage: string | null; holdExpiresAt: Date | null }) =>
  row.source === 'direct' && row.contactLanguage !== null && row.holdExpiresAt === null;
