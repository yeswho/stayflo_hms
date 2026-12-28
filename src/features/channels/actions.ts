'use server';

import { action } from '@/server/action';
import { ChannelConnectionInput, ConnectChannelInput } from './model';
import * as connections from './service/connections';

// OTA channel connections (Unit 9.1, ADR-030): channel.manage (GM and org admin).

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
