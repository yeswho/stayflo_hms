'use server';

import type { ActionResult } from '@/server/action';
import { unstable_rethrow } from 'next/navigation';
import { toFailure } from '@/server/action';
import { DomainError } from '@/server/errors';
import { guestAction } from '@/server/guest-action';
import { GuestCancelInput, GuestOrderInput, VerifyGuestInput } from './model';
import { guestResolver, verifyGuest } from './service/guest';
import * as orders from './service/orders';

// Guest QR actions (Unit 5.5, ADR-026): no Clerk session; the room token and the signed guest cookie
// stand in for it. Each call is rate limited and audited with actor `guest`.

export const placeGuestOrder = guestAction(
  { name: 'kitchen_order.guest_place', input: GuestOrderInput, idempotent: true, resolve: guestResolver({ order: true }) },
  ({ ctx, tx, input, audit }) => orders.placeGuestOrder(ctx, tx, input, audit),
);

export const cancelGuestOrder = guestAction(
  { name: 'kitchen_order.guest_cancel', input: GuestCancelInput, resolve: guestResolver({ order: false }) },
  ({ ctx, tx, input, audit }) => orders.cancelGuestOrder(ctx, tx, input.orderId, audit),
);

/**
 * Confirms the stay with the primary guest's last name and sets the guest cookie. Not a guestAction: it is
 * the step that creates the session. Wrong names count towards the room and address limits.
 */
export async function verifyGuestStay(call: { token: string; input: unknown }): Promise<ActionResult<{ verified: true }>> {
  const requestId = crypto.randomUUID();
  try {
    const parsed = VerifyGuestInput.safeParse(call?.input);
    if (typeof call?.token !== 'string' || !parsed.success) {
      throw new DomainError('VALIDATION_ERROR', 'Enter the last name on the booking.', { fieldErrors: { lastName: ['required'] } });
    }
    await verifyGuest(call.token, parsed.data.lastName, requestId);
    return { ok: true, data: { verified: true } };
  } catch (error) {
    unstable_rethrow(error);
    return toFailure(error, 'guest.verify', requestId);
  }
}
