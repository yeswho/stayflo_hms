'use server';

import { action } from '@/server/action';
import { ChannelConnectionInput, ChannelStatusInput, ConnectChannelInput, SaveMappingInput } from './model';
import * as connections from './service/connections';
import * as mappings from './service/mappings';

// OTA channel connections and their mapping (Units 9.1–9.2, ADR-030): channel.manage (GM and org admin).

export const connectChannel = action(
  { name: 'channel.connect', scope: 'property', permission: 'channel.manage', input: ConnectChannelInput, idempotent: true },
  ({ ctx, tx, input, audit }) => connections.connectChannel(ctx, tx, input, audit),
);

export const testChannel = action(
  { name: 'channel.test', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: false },
  ({ ctx, tx, input, audit }) => connections.testChannel(ctx, tx, input.connectionId, audit),
);

export const disconnectChannel = action(
  { name: 'channel.disconnect', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: true },
  ({ ctx, tx, input, audit }) => connections.disconnectChannel(ctx, tx, input.connectionId, audit),
);

// Mapping, syncing state and resync (Units 9.2–9.3)

export const refreshChannelCatalog = action(
  { name: 'channel.refresh_catalog', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: false },
  ({ ctx, tx, input, audit }) => mappings.refreshCatalog(ctx, tx, input.connectionId, audit),
);

export const saveChannelMapping = action(
  { name: 'channel.save_mapping', scope: 'property', permission: 'channel.manage', input: SaveMappingInput, idempotent: true },
  ({ ctx, tx, input, audit }) => mappings.saveMapping(ctx, tx, input, audit),
);

export const setChannelStatus = action(
  { name: 'channel.set_status', scope: 'property', permission: 'channel.manage', input: ChannelStatusInput, idempotent: true },
  ({ ctx, tx, input, audit }) => mappings.setChannelStatus(ctx, tx, input, audit),
);

export const resyncChannel = action(
  { name: 'channel.resync', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: true },
  ({ ctx, tx, input, audit }) => mappings.resyncChannel(ctx, tx, input.connectionId, audit),
);
