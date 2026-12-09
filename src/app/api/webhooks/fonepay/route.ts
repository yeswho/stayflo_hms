import type { NextRequest } from 'next/server';
import * as z from 'zod';
import { handleFonepayNotification } from '@/features/payments';
import { logger } from '@/libs/Logger';
import { withTenant } from '@/server/db';

// Fonepay payment notifications (Unit 4.6, FR-11.3). Each property gives Fonepay its own URL,
// `/api/webhooks/fonepay?o=<org>&p=<property>` (shown on the Payment gateways page), because each
// property has its own merchant code and secret key. The fields come as a query string or a form/JSON
// body; `DV` must verify under that property's key, and then the status check settles the intent. Answers:
// 200 handled (or nothing to do), 401 bad signature, 400 unusable request; 500 lets Fonepay retry.

const Target = z.object({ o: z.string().regex(/^org_\w{1,60}$/), p: z.uuid() });

async function fields(request: NextRequest): Promise<Record<string, string>> {
  const out: Record<string, string> = Object.fromEntries(request.nextUrl.searchParams);
  if (request.method === 'POST') {
    const type = request.headers.get('content-type') ?? '';
    const body = type.includes('application/json')
      ? await request.json().catch(() => ({})) as Record<string, unknown>
      : Object.fromEntries(await request.formData().catch(() => new FormData()));
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === 'string' || typeof value === 'number') {
        out[key] = String(value);
      }
    }
  }
  return out;
}

async function handle(request: NextRequest) {
  const params = await fields(request);
  const target = Target.safeParse(params);
  if (!target.success || !params.PRN || !/^\w{1,64}$/.test(params.PRN)) {
    return Response.json({ outcome: 'bad_request' }, { status: 400 });
  }
  const scope = { orgId: target.data.o, propertyId: target.data.p };
  try {
    const result = await withTenant({ orgId: scope.orgId }, tx => handleFonepayNotification(tx, scope, params));
    if (result.outcome === 'invalid_signature') {
      logger.warn('Fonepay notification with an invalid signature for property {propertyId}', { propertyId: scope.propertyId });
      return Response.json(result, { status: 401 });
    }
    logger.info('Fonepay notification {prn}: {outcome}', { prn: params.PRN, outcome: result.outcome });
    return Response.json(result);
  } catch (error) {
    logger.error('Fonepay notification {prn} failed: {reason}', { prn: params.PRN, reason: error instanceof Error ? error.message : String(error) });
    return Response.json({ outcome: 'error' }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
