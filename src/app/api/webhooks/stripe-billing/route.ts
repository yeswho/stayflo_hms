import type { NextRequest } from 'next/server';
import { readBillingEvent, syncStripeSubscription } from '@/features/platform/service/stripeBilling';
import { stripeBilling } from '@/libs/BillingEnv';
import { logger } from '@/libs/Logger';
import { withSystem } from '@/server/db';

// StayFlo's own Stripe account calls this for subscription changes (Unit 12.4, FR-24.4, ADR-040). The
// signature must verify under STRIPE_BILLING_WEBHOOK_SECRET; then the subscription it names is fetched from
// Stripe and copied onto the group's row. A system transaction (ADR-040's exception to rule 1): no user is
// signed in, and the group comes from the metadata StayFlo itself put on the Stripe subscription, read back
// from Stripe with StayFlo's key, never from the request. Answers: 200 done or nothing to do, 401 bad
// signature, 503 not set up; 500 lets Stripe retry.

export async function POST(request: NextRequest) {
  const config = stripeBilling();
  if (!config) {
    return Response.json({ outcome: 'not_configured' }, { status: 503 });
  }
  const body = await request.text();
  if (body.length === 0 || body.length > 256_000) {
    return Response.json({ outcome: 'bad_request' }, { status: 400 });
  }
  try {
    const event = await readBillingEvent(config, request.headers.get('stripe-signature'), body);
    if (event.outcome === 'invalid_signature') {
      logger.warn('Stripe billing webhook with an invalid signature');
      return Response.json({ outcome: event.outcome }, { status: 401 });
    }
    if (event.outcome === 'ignored') {
      return Response.json({ outcome: event.outcome });
    }
    const synced = await withSystem(tx => syncStripeSubscription(tx, event.subscription));
    logger.info('Stripe billing webhook: {outcome}', { outcome: synced.outcome });
    return Response.json({ outcome: synced.outcome });
  } catch (error) {
    logger.error('Stripe billing webhook failed: {reason}', { reason: error instanceof Error ? error.message : String(error) });
    return Response.json({ outcome: 'error' }, { status: 500 });
  }
}
