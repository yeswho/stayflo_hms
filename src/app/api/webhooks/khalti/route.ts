import type { NextRequest } from 'next/server';
import * as z from 'zod';
import { ProviderError, settleIntent } from '@/features/payments';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';

// Khalti's return URL (Unit 4.5, FR-11.2). After paying, Khalti sends the guest's browser here with
// `pidx`, `status`, `amount` and more; none of it is trusted. We add `o` (org) and `i` (intent) when
// creating the link, open a tenant transaction for that org, and settle the intent through Khalti's
// lookup, which alone decides whether money arrived and how much. The guest then sees a plain result page.
// A forged or replayed request can at most make us ask Khalti again.

const Query = z.object({ o: z.string().regex(/^org_\w{1,60}$/), i: z.uuid(), pidx: z.string().regex(/^\w{1,64}$/) });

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
    const settled = await withTenant({ orgId }, tx => settleIntent(tx, { orgId }, intentId, { expectRef: pidx }));
    if (!settled || 'ignored' in settled) {
      logger.warn('Khalti callback for an unknown intent or reference: {intentId}', { intentId });
      return result(request, 'failed');
    }
    logger.info('Khalti callback {intentId}: {status}', { intentId, status: settled.status });
    return result(request, settled.status === 'succeeded' ? 'succeeded' : settled.status === 'pending' || settled.status === 'created' ? 'pending' : settled.status === 'expired' ? 'expired' : 'failed');
  } catch (error) {
    // Khalti unreachable or a transient database error: the poll job settles it later
    logger.error('Khalti callback {intentId} failed: {reason}', { intentId, reason: error instanceof ProviderError ? error.reason : error instanceof Error ? error.message : String(error) });
    return result(request, 'pending');
  }
}
