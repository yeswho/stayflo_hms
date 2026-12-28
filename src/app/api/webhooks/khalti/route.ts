import type { NextRequest } from 'next/server';
import * as z from 'zod';
import { onPaymentSettled } from '@/features/booking';
import { ProviderError, settleIntent } from '@/features/payments';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';

// Khalti's return URL (Unit 4.5, FR-11.2). After paying, Khalti sends the guest's browser here with
// `pidx`, `status`, `amount` and more; none of it is trusted. We add `o` (org) and `i` (intent) when
// creating the link, open a tenant transaction for that org, and settle the intent through Khalti's
// lookup, which alone decides whether money arrived and how much. The guest then sees a plain result page.
// A forged or replayed request can at most make us ask Khalti again. A payment for a booking made on a
// hotel's website (Unit 10.3) confirms it here at once, and the guest goes back to the booking's own page,
// the address stored on the intent when it was created (never one from the request). The fake gateway
// (development and e2e) comes back here too.

const Query = z.object({ o: z.string().regex(/^org_\w{1,60}$/), i: z.uuid(), pidx: z.string().regex(/^\w{1,64}$/) });

/** A website booking's page, with the outcome for it to say; the address was built by the server. */
function toBooking(returnUrl: string, status: Shown) {
  const url = new URL(returnUrl);
  url.searchParams.set('payment', status);
  return Response.redirect(url, 303);
}

type Shown = 'succeeded' | 'pending' | 'failed' | 'expired';

function result(request: NextRequest, status: Shown) {
  return Response.redirect(new URL(`/payment/${status}`, request.nextUrl.origin), 303);
}

export async function GET(request: NextRequest) {
  const query = Query.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!query.success) {
    logger.warn('Khalti callback with an unusable query');
    return result(request, 'failed');
  }
  const { o: orgId, i: intentId, pidx } = query.data;
  try {
    const settled = await withTenant({ orgId }, async (tx) => {
      const outcome = await settleIntent(tx, { orgId }, intentId, { expectRef: pidx });
      if (outcome && !('ignored' in outcome) && outcome.status === 'succeeded' && outcome.returnUrl) {
        await onPaymentSettled(tx, { orgId, propertyId: outcome.propertyId }, intentId, 'succeeded');
      }
      return outcome;
    });
    if (!settled || 'ignored' in settled) {
      logger.warn('Khalti callback for an unknown intent or reference: {intentId}', { intentId });
      return result(request, 'failed');
    }
    logger.info('Khalti callback {intentId}: {status}', { intentId, status: settled.status });
    const shown: Shown = settled.status === 'succeeded' ? 'succeeded' : settled.status === 'pending' || settled.status === 'created' ? 'pending' : settled.status === 'expired' ? 'expired' : 'failed';
    return settled.returnUrl ? toBooking(settled.returnUrl, shown) : result(request, shown);
  } catch (error) {
    // Khalti unreachable or a transient database error: the poll job settles it later
    logger.error('Khalti callback {intentId} failed: {reason}', { intentId, reason: error instanceof ProviderError ? error.reason : error instanceof Error ? error.message : String(error) });
    return result(request, 'pending');
  }
}
