'use server';

import { action } from '@/server/action';
import { EventFields, SetEventStatusInput, SetVenueActiveInput, UpdateEventInput, UpdateVenueInput, VenueInput } from './model';
import * as events from './service/events';
import * as venues from './service/venues';

// Halls and events (Unit 14.2, FR-27.1). Venues are set up with `inventory.manage`; events are booked by
// the front desk with `event.manage`.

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
