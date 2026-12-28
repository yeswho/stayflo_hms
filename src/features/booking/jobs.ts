import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { ProviderError } from '@/features/payments';
import { expireHold, onPaymentSettled, refundBooking } from './service/settle';

// Website booking jobs (Unit 10.3, ARCHITECTURE §7.6), all tenant jobs. Each looks at the booking's state
// first, so a second delivery finds nothing to do (job_run dedupes the job itself too).

/** `booking.hold_expired`: releases an unpaid hold, after asking the gateway one last time. */
export const bookingHoldExpired: JobHandler<TopicPayload<'booking.hold_expired'>> = async ({ tx, orgId, payload }) =>
  ({ reservationId: payload.reservationId, ...await expireHold(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.reservationId) });

/** `payment.settled`: a website booking's payment confirms it, books it again, or is refunded. */
export const paymentSettled: JobHandler<TopicPayload<'payment.settled'>> = async ({ tx, orgId, payload }) =>
  ({ intentId: payload.intentId, ...await onPaymentSettled(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.intentId, payload.status) });

/**
 * `booking.refund`: gives back through the gateway what the booking no longer owes. An unreachable gateway
 * throws, so BullMQ retries; a refusal is handed to the general managers and the job ends.
 */
export const bookingRefund: JobHandler<TopicPayload<'booking.refund'>> = async ({ tx, orgId, payload }) => {
  try {
    return { reservationId: payload.reservationId, ...await refundBooking(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.reservationId, payload.reason) };
  } catch (error) {
    if (error instanceof ProviderError && error.reason !== 'unavailable') {
      return { reservationId: payload.reservationId, refused: error.reason };
    }
    throw error;
  }
};
