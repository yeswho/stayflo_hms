'use server';

import { partnerAction } from '@/server/partner-action';
import { PortalBookInput, PortalCancelInput } from './model';
import { bookForPartner, cancelForPartner } from './service/portal';

// The partner portal (Unit 12.2, FR-24.2, ADR-038): a travel agency or company books its negotiated rates
// and cancels its own bookings. Signed in with Clerk, outside the hotel group's organization; every call is
// scoped to the account of the membership in the URL and audited with actor `partner`.

/** Books a stay on one of the account's plans: confirmed at once and billed to the account. */
export const bookAsPartner = partnerAction(
  { name: 'partner.book', input: PortalBookInput, idempotent: true },
  ({ ctx, tx, input, audit }) => bookForPartner(ctx, tx, input, audit),
);

/** Cancels one of the account's bookings under its plan's cancellation policy. */
export const cancelAsPartner = partnerAction(
  { name: 'partner.cancel', input: PortalCancelInput },
  ({ ctx, tx, input, audit }) => cancelForPartner(ctx, tx, input, audit),
);
