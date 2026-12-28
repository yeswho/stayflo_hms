import type { TenantContext } from '@/server/tenant';
import { withTenant } from '@/server/db';
import { listConnections } from './service/connections';
import 'server-only';

export type ChannelConnectionView = Awaited<ReturnType<typeof listConnections>>[number];

/** The property's live channel connections, for Settings → Channels (Unit 9.1). */
export function getChannelConnections(ctx: TenantContext): Promise<ChannelConnectionView[]> {
  return withTenant(ctx, tx => listConnections(tx, ctx));
}
