import type { TenantContext } from '@/server/tenant';
import { withTenant } from '@/server/db';
import { listConnections } from './service/connections';
import { mappingChoices, mappingView } from './service/mappings';
import 'server-only';

export type ChannelConnectionView = Awaited<ReturnType<typeof listConnections>>[number];

/** The property's live channel connections, for Settings → Channels (Unit 9.1). */
export function getChannelConnections(ctx: TenantContext): Promise<ChannelConnectionView[]> {
  return withTenant(ctx, tx => listConnections(tx, ctx));
}

export type ChannelMappingView = Awaited<ReturnType<typeof mappingView>>;
export type ChannelMappingChoices = Awaited<ReturnType<typeof mappingChoices>>;

/** Each live connection's catalogue and mapping, and the property's room types and plans (Unit 9.2). */
export function getChannelMappings(ctx: TenantContext, connectionIds: string[]): Promise<{ mappings: Record<string, ChannelMappingView>; choices: ChannelMappingChoices }> {
  return withTenant(ctx, async (tx) => {
    const mappings: Record<string, ChannelMappingView> = {};
    for (const id of connectionIds) {
      mappings[id] = await mappingView(tx, ctx, id);
    }
    return { mappings, choices: await mappingChoices(tx, ctx) };
  });
}
