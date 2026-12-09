import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';

/**
 * `reservation.created`: nothing to do yet. The topic exists so bookings are announced from the start;
 * the confirmation message and the channel manager's availability push (Phase 2) will do their work here.
 */
export const reservationCreated: JobHandler<TopicPayload<'reservation.created'>> = async ({ payload }) =>
  ({ reservationId: payload.reservationId, handled: 'no consumers yet' });

/**
 * `reservation.cancelled` (cancel or no-show): nothing to do yet. Unit 4.2 posts `feeMinor` to the folio
 * here, idempotently through `job_run`.
 */
export const reservationCancelled: JobHandler<TopicPayload<'reservation.cancelled'>> = async ({ payload }) =>
  ({ reservationId: payload.reservationId, handled: 'fee posting arrives with Unit 4.2' });
