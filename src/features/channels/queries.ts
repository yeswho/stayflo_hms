import type { TenantContext } from '@/server/tenant';
import { withTenant } from '@/server/db';
import { listConnections } from './service/connections';
import { channelAlerts, syncLogs } from './service/health';
import { mappingChoices, mappingView } from './service/mappings';
import { attentionCount, bookingQueue, reservationChannel } from './service/queue';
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

export type ChannelBookingQueue = Awaited<ReturnType<typeof bookingQueue>>;
export type { SyncLogRow } from './service/health';

/** The OTA bookings page (Unit 9.4): what needs attention, and the latest others. */
export function getChannelBookingQueue(ctx: TenantContext): Promise<ChannelBookingQueue> {
  return withTenant(ctx, tx => bookingQueue(tx, ctx));
}

/** OTA bookings waiting for staff, for the banner on the front desk (Unit 9.4). */
export function getChannelAttentionCount(ctx: TenantContext): Promise<number> {
  return withTenant(ctx, tx => attentionCount(tx, ctx));
}

export type ReservationChannel = NonNullable<Awaited<ReturnType<typeof reservationChannel>>>;

/** The OTA booking behind a reservation, or null (Unit 9.4). */
export function getReservationChannel(ctx: TenantContext, reservationId: string): Promise<ReservationChannel | null> {
  return withTenant(ctx, tx => reservationChannel(tx, ctx, reservationId));
}

export type { ChannelBookingRow } from './service/queue';

/** The latest pushes of each connection, for the sync log sheet (Unit 9.5). */
export function getChannelSyncLogs(ctx: TenantContext, connectionIds: string[]) {
  return withTenant(ctx, tx => syncLogs(tx, ctx, connectionIds));
}

/** This property's channel alerts past their thresholds, for the general manager's banner (Unit 9.5). */
export function getChannelAlerts(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const { failing, waiting } = await channelAlerts(tx, new Date(), ctx);
    return {
      failing: failing.map(f => ({ connectionId: f.connectionId, provider: f.provider, lastError: f.lastError, since: f.since })),
      oldestWaiting: waiting[0]?.since ?? null,
    };
  });
}
