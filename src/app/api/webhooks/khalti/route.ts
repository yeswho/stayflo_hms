import type { NextRequest } from 'next/server';
import { logger } from '@/libs/Logger';
import { returnFromGateway } from '../gatewayReturn';

// Khalti's return URL (Unit 4.5, FR-11.2). After paying, Khalti sends the guest's browser here with `pidx`,
// `status`, `amount` and more; only `pidx` is used, and only to check it is the reference we stored. The
// fake gateway (development and e2e, Unit 10.3) comes back here too. See gatewayReturn.ts.

export async function GET(request: NextRequest) {
  const pidx = request.nextUrl.searchParams.get('pidx') ?? '';
  if (!/^\w{1,64}$/.test(pidx)) {
    logger.warn('Khalti callback without a usable pidx');
    return Response.redirect(new URL('/payment/failed', request.nextUrl.origin), 303);
  }
  return returnFromGateway(request, 'Khalti', pidx);
}
