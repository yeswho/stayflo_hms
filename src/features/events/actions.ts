'use server';

import { action } from '@/server/action';
import { CloseEventInput, EventFields, EventSettingsInput, SetEventStatusInput, SetVenueActiveInput, UpdateEventInput, UpdateVenueInput, VenueInput } from './model';
import * as events from './service/events';
import * as settings from './service/settings';
import * as venues from './service/venues';

// Halls and events (Units 14.2–14.3, FR-27). Venues are set up with `inventory.manage`; events are booked
// and closed by the front desk with `event.manage`; a discount above the front desk limit, or waiving a late
// cancellation's fee, also needs `event.discount` (checked in the service); the property's event terms need
// `property.settings.manage`.

export const createVenue = action(
  { name: 'venue.create', scope: 'property', permission: 'inventory.manage', input: VenueInput, idempotent: true },
  ({ ctx, tx, input, audit }) => venues.createVenue(ctx, tx, input, audit),
);

export const updateVenue = action(
  { name: 'venue.update', scope: 'property', permission: 'inventory.manage', input: UpdateVenueInput, idempotent: true },
  ({ ctx, tx, input, audit }) => venues.updateVenue(ctx, tx, input, audit),
);

export const setVenueActive = action(
  { name: 'venue.set_active', scope: 'property', permission: 'inventory.manage', input: SetVenueActiveInput, idempotent: true },
  ({ ctx, tx, input, audit }) => venues.setVenueActive(ctx, tx, input, audit),
);

export const createEvent = action(
  { name: 'event.create', scope: 'property', permission: 'event.manage', input: EventFields, idempotent: true },
  ({ ctx, tx, input, audit }) => events.createEvent(ctx, tx, input, audit),
);

export const updateEvent = action(
  { name: 'event.update', scope: 'property', permission: 'event.manage', input: UpdateEventInput, idempotent: true },
  ({ ctx, tx, input, audit }) => events.updateEvent(ctx, tx, input, audit),
);

export const setEventStatus = action(
  { name: 'event.set_status', scope: 'property', permission: 'event.manage', input: SetEventStatusInput, idempotent: true },
  ({ ctx, tx, input, audit }) => events.setEventStatus(ctx, tx, input, audit),
);

export const closeEvent = action(
  { name: 'event.close', scope: 'property', permission: 'event.manage', input: CloseEventInput, idempotent: true },
  ({ ctx, tx, input, audit }) => events.closeEvent(ctx, tx, input, audit),
);

export const updateEventSettings = action(
  { name: 'event.settings.update', scope: 'property', permission: 'property.settings.manage', input: EventSettingsInput, idempotent: true },
  ({ ctx, tx, input, audit }) => settings.updateEventSettings(ctx, tx, input, audit),
);
