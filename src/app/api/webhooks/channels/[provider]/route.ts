import type { NextRequest } from 'next/server';
import * as z from 'zod';
import { receiveWebhook, WEBHOOK_SECRET_HEADER } from '@/features/channels';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';

// The channel manager's booking webhook (Unit 9.4, ARCHITECTURE §7.5). One URL per connection,
// `/api/webhooks/channels/<provider>?o=<org>&c=<connection>`, registered when syncing starts. The body is
// not trusted: a call whose secret header matches the connection's only queues a read of the partner's
// feed. Answers: 200 queued, 401 wrong secret, 404 unknown connection, 400 unusable, 500 lets the partner retry.

const Target = z.object({ o: z.string().regex(/^org_\w{1,60}$/), c: z.uuid() });

export async function POST(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const target = Target.safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!target.success || !/^[a-z]{1,20}$/.test(provider)) {
    return Response.json({ outcome: 'bad_request' }, { status: 400 });
  }
  try {
    const outcome = await withTenant({ orgId: target.data.o }, tx => receiveWebhook(tx, target.data.o, target.data.c, provider, request.headers.get(WEBHOOK_SECRET_HEADER)));
    if (outcome !== 'queued') {
      logger.warn('Channel webhook for connection {connectionId}: {outcome}', { connectionId: target.data.c, outcome });
    }
    return Response.json({ outcome }, { status: outcome === 'queued' ? 200 : outcome === 'invalid_secret' ? 401 : 404 });
  } catch (error) {
    logger.error('Channel webhook for connection {connectionId} failed: {reason}', { connectionId: target.data.c, reason: error instanceof Error ? error.message : String(error) });
    return Response.json({ outcome: 'error' }, { status: 500 });
  }
}
