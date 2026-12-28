'use server';

import { Env } from '@/libs/Env';
import { action } from '@/server/action';
import { BookChannelAsInput, ChannelBookingInput, ChannelBookingReasonInput, ChannelConnectionInput, ChannelStatusInput, ConnectChannelInput, SaveMappingInput } from './model';
import * as connections from './service/connections';
import * as mappings from './service/mappings';
import * as queue from './service/queue';
import { simulateBooking } from './service/simulate';

// OTA channel connections and their mapping (Units 9.1–9.3, ADR-030): channel.manage (GM and org admin).
// OTA bookings that need attention (Unit 9.4): front-office permissions, like booking by hand.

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
  ({ ctx, tx, input, audit }) => mappings.setChannelStatus(ctx, tx, input, audit, Env.NEXT_PUBLIC_APP_URL),
);

export const resyncChannel = action(
  { name: 'channel.resync', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: true },
  ({ ctx, tx, input, audit }) => mappings.resyncChannel(ctx, tx, input.connectionId, audit),
);

/** A booking from the fake channel, for development and tests only (Unit 9.5). */
export const simulateChannelBooking = action(
  { name: 'channel.simulate_booking', scope: 'property', permission: 'channel.manage', input: ChannelConnectionInput, idempotent: true },
  ({ ctx, tx, input, audit }) => simulateBooking(ctx, tx, input.connectionId, audit),
);

// OTA bookings that need attention (Unit 9.4)

export const retryChannelBooking = action(
  { name: 'channel_booking.retry', scope: 'property', permission: 'reservation.create', input: ChannelBookingInput, idempotent: true },
  ({ ctx, tx, input, audit }) => queue.retryChannelBooking(ctx, tx, input.id, audit),
);

export const bookChannelBookingAs = action(
  { name: 'channel_booking.book_as', scope: 'property', permission: 'reservation.create', input: BookChannelAsInput, idempotent: true },
  ({ ctx, tx, input, audit }) => queue.bookChannelBookingAs(ctx, tx, input, audit),
);

export const overbookChannelBooking = action(
  { name: 'channel_booking.overbook', scope: 'property', permission: 'reservation.overbook', input: ChannelBookingReasonInput, idempotent: true },
  ({ ctx, tx, input, audit }) => queue.overbookChannelBooking(ctx, tx, input, audit),
);

export const rejectChannelBooking = action(
  { name: 'channel_booking.reject', scope: 'property', permission: 'reservation.cancel', input: ChannelBookingReasonInput, idempotent: true },
  ({ ctx, tx, input, audit }) => queue.rejectChannelBooking(ctx, tx, input, audit),
);

export const revealChannelGuest = action(
  { name: 'channel_booking.reveal', scope: 'property', permission: 'guest.pii.read', input: ChannelBookingInput, idempotent: false },
  ({ ctx, tx, input, audit }) => queue.revealChannelGuest(ctx, tx, input.id, audit),
);
