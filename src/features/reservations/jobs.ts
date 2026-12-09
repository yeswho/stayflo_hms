import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { and, eq } from 'drizzle-orm';
import { postCancellationFee } from '@/features/folio';
import { ratePlan } from '@/models/Schema';
import { reservation } from './schema';

/**
 * `reservation.created`: nothing to do yet. The topic exists so bookings are announced from the start;
 * the confirmation message and the channel manager's availability push (Phase 2) will do their work here.
 */
export const reservationCreated: JobHandler<TopicPayload<'reservation.created'>> = async ({ payload }) =>
  ({ reservationId: payload.reservationId, handled: 'no consumers yet' });

/**
 * `reservation.cancelled` (cancel or no-show): posts `feeMinor` to the reservation's window 1 (Unit 4.2),
 * taxed as the cancellation fee charge code is. A fee taken from a tax-inclusive plan's prices includes
 * its taxes. Idempotent: the folio keeps one fee per reservation, and job_run dedupes the job itself.
 */
export const reservationCancelled: JobHandler<TopicPayload<'reservation.cancelled'>> = async ({ tx, orgId, payload }) => {
  const [booking] = await tx
    .select({ taxInclusive: ratePlan.taxInclusive })
    .from(reservation)
    .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
    .where(and(eq(reservation.orgId, orgId!), eq(reservation.id, payload.reservationId)));
  const result = await postCancellationFee(tx, { orgId: orgId!, propertyId: payload.propertyId }, {
    reservationId: payload.reservationId,
    kind: payload.kind,
    feeMinor: BigInt(payload.feeMinor),
    taxInclusive: booking?.taxInclusive ?? false,
  });
  return { reservationId: payload.reservationId, ...result };
};
