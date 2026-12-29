import type { NextRequest } from 'next/server';
import { onPaymentSettled } from '@/features/booking';
import { ProviderError, settleIntent } from '@/features/payments';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';

// The guest's browser coming back from a gateway's page (Khalti, Unit 4.5; Stripe and Razorpay, Unit 12.4).
// Whatever the provider adds to the URL is untrusted: we added `o` (org) and `i` (intent) when we asked for
// the page, open a tenant transaction for that org, and settle the intent through the provider's lookup,
// which alone decides whether money arrived and how much. A forged or replayed request can at most make us
// ask the provider again. A website booking's payment confirms it here at once, and the guest goes back to
// the booking's own page, the address stored on the intent (never one from the request).

type Shown = 'succeeded' | 'pending' | 'failed' | 'expired';

const ORG = /^org_\w{1,60}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function result(request: NextRequest, status: Shown) {
  return Response.redirect(new URL(`/payment/${status}`, request.nextUrl.origin), 303);
}

/** A website booking's page, with the outcome for it to say; the address was built by the server. */
function toBooking(returnUrl: string, status: Shown) {
  const url = new URL(returnUrl);
  url.searchParams.set('payment', status);
  return Response.redirect(url, 303);
}

/** Settles the intent named in the return URL and sends the browser to a plain result page. */
export async function returnFromGateway(request: NextRequest, name: string, expectRef?: string) {
  const orgId = request.nextUrl.searchParams.get('o') ?? '';
  const intentId = request.nextUrl.searchParams.get('i') ?? '';
  if (!ORG.test(orgId) || !UUID.test(intentId)) {
    logger.warn('{name} return with an unusable query', { name });
    return result(request, 'failed');
  }
  try {
    const settled = await withTenant({ orgId }, async (tx) => {
      const outcome = await settleIntent(tx, { orgId }, intentId, { expectRef });
      if (outcome && !('ignored' in outcome) && outcome.status === 'succeeded' && outcome.returnUrl) {
        await onPaymentSettled(tx, { orgId, propertyId: outcome.propertyId }, intentId, 'succeeded');
      }
      return outcome;
    });
    if (!settled || 'ignored' in settled) {
      logger.warn('{name} return for an unknown intent or reference: {intentId}', { name, intentId });
      return result(request, 'failed');
    }
    logger.info('{name} return {intentId}: {status}', { name, intentId, status: settled.status });
    const shown: Shown = settled.status === 'succeeded' ? 'succeeded' : settled.status === 'pending' || settled.status === 'created' ? 'pending' : settled.status === 'expired' ? 'expired' : 'failed';
    return settled.returnUrl ? toBooking(settled.returnUrl, shown) : result(request, shown);
  } catch (error) {
    // The provider unreachable or a transient database error: the poll job settles it later
    logger.error('{name} return {intentId} failed: {reason}', { name, intentId, reason: error instanceof ProviderError ? error.reason : error instanceof Error ? error.message : String(error) });
    return result(request, 'pending');
  }
}
