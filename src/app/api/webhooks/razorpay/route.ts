import type { NextRequest } from 'next/server';
import * as z from 'zod';
import { onPaymentSettled } from '@/features/booking';
import { handleGatewayWebhook } from '@/features/payments';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';
import { returnFromGateway } from '../gatewayReturn';

// Razorpay (Unit 12.4, FR-24.4, ADR-040).
// GET: the guest's browser back from Razorpay's page, `?o=<org>&i=<intent>` (see gatewayReturn.ts).
// POST: Razorpay's webhook, at the property's own URL `?o=<org>&p=<property>` (shown in Payment gateways),
// because each property has its own account and webhook secret. The signature must verify over the raw
// body; then the lookup settles the intent. Answers: 200 handled or nothing to do (a repeat finds the
// intent final), 401 bad signature, 400 unusable request; 500 lets Razorpay retry.

const Target = z.object({ o: z.string().regex(/^org_\w{1,60}$/), p: z.uuid() });

export function GET(request: NextRequest) {
  return returnFromGateway(request, 'Razorpay');
}

export async function POST(request: NextRequest) {
  const target = Target.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  const body = await request.text();
  if (!target.success || body.length === 0 || body.length > 256_000) {
    return Response.json({ outcome: 'bad_request' }, { status: 400 });
  }
  const scope = { orgId: target.data.o, propertyId: target.data.p };
  try {
    const result = await withTenant({ orgId: scope.orgId }, async (tx) => {
      const outcome = await handleGatewayWebhook(tx, scope, 'razorpay', { signature: request.headers.get('x-razorpay-signature'), body });
      // A website booking paid with the tab closed is confirmed here, like on the return
      if (outcome.outcome === 'settled' && outcome.status === 'succeeded' && outcome.returnUrl) {
        await onPaymentSettled(tx, scope, outcome.intentId, 'succeeded');
      }
      return outcome;
    });
    if (result.outcome === 'invalid_signature') {
      logger.warn('Razorpay webhook with an invalid signature for property {propertyId}', { propertyId: scope.propertyId });
      return Response.json({ outcome: result.outcome }, { status: 401 });
    }
    logger.info('Razorpay webhook: {outcome}', { outcome: result.outcome });
    return Response.json({ outcome: result.outcome });
  } catch (error) {
    logger.error('Razorpay webhook failed: {reason}', { reason: error instanceof Error ? error.message : String(error) });
    return Response.json({ outcome: 'error' }, { status: 500 });
  }
}
