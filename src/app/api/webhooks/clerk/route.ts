import type { NextRequest } from 'next/server';
import { verifyWebhook } from '@clerk/nextjs/webhooks';
import { applyClerkEvent } from '@/features/tenancy';
import { Env } from '@/libs/Env';
import { logger } from '@/libs/Logger';
import { withSystem } from '@/server/db';

// Mirrors Clerk organizations and memberships into Postgres (ARCHITECTURE §6.3).
// Clerk Dashboard → Webhooks → endpoint `https://<host>/api/webhooks/clerk`, subscribed to
// organization.* and organizationMembership.*; put its signing secret in CLERK_WEBHOOK_SIGNING_SECRET.
// Responses: 200 applied or ignored, 400 bad signature, 500 processing error, 503 secret not configured.
// Svix retries every non-2xx with backoff, and every handler is idempotent, so retries are safe.
export async function POST(request: NextRequest) {
  const signingSecret = Env.CLERK_WEBHOOK_SIGNING_SECRET;
  if (!signingSecret) {
    logger.error('Clerk webhook received but CLERK_WEBHOOK_SIGNING_SECRET is not set');
    return new Response('Webhook not configured', { status: 503 });
  }

  let event: Awaited<ReturnType<typeof verifyWebhook>>;
  try {
    event = await verifyWebhook(request, { signingSecret });
  } catch (error) {
    logger.warn('Rejected Clerk webhook: {reason}', { reason: error instanceof Error ? error.message : String(error) });
    return new Response('Invalid webhook signature', { status: 400 });
  }

  try {
    const outcome = await withSystem(tx => applyClerkEvent(tx, event));
    logger.info('Clerk webhook {type}: {outcome}', { type: event.type, outcome });
    return Response.json({ outcome });
  } catch (error) {
    logger.error('Clerk webhook {type} failed: {reason}', {
      type: event.type,
      reason: error instanceof Error ? error.message : String(error),
    });
    return new Response('Webhook processing failed', { status: 500 });
  }
}
