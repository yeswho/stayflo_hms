'use server';

import { action } from '@/server/action';
import { CloseEventInput, EquipmentItemInput, EventFields, EventSettingsInput, ImportAttendeesInput, LinkGroupInput, MoveMealInput, SaveAttendeesInput, SetEquipmentItemActiveInput, SetEventStatusInput, SetVenueActiveInput, UpdateEquipmentItemInput, UpdateEventInput, UpdateVenueInput, VenueInput } from './model';
import * as attendees from './service/attendees';
import * as equipment from './service/equipment';
import * as events from './service/events';
import * as groups from './service/groups';
import * as kitchen from './service/kitchen';
import * as settings from './service/settings';
import * as venues from './service/venues';

// Halls and events (Units 14.2–14.4, FR-27). Venues are set up with `inventory.manage`; events are booked
// and closed by the front desk with `event.manage`, which also keeps the guest list and the group block
// link; a discount above the front desk limit, or waiving a late cancellation's fee, also needs
// `event.discount` (checked in the service); the property's event terms need `property.settings.manage`.
// The kitchen moves event meals on with `kot.prepare`, as it does room-service tickets. Shared equipment
// (Unit 15.6) is set up with the venues, with `inventory.manage`.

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

export const createEquipmentItem = action(
  { name: 'event.equipment.create', scope: 'property', permission: 'inventory.manage', input: EquipmentItemInput, idempotent: true },
  ({ ctx, tx, input, audit }) => equipment.createEquipmentItem(ctx, tx, input, audit),
);

export const updateEquipmentItem = action(
  { name: 'event.equipment.update', scope: 'property', permission: 'inventory.manage', input: UpdateEquipmentItemInput, idempotent: true },
  ({ ctx, tx, input, audit }) => equipment.updateEquipmentItem(ctx, tx, input, audit),
);

export const setEquipmentItemActive = action(
  { name: 'event.equipment.set_active', scope: 'property', permission: 'inventory.manage', input: SetEquipmentItemActiveInput, idempotent: true },
  ({ ctx, tx, input, audit }) => equipment.setEquipmentItemActive(ctx, tx, input, audit),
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

export const moveEventMeal = action(
  { name: 'event.meal.move', scope: 'property', permission: 'kot.prepare', input: MoveMealInput, idempotent: true },
  ({ ctx, tx, input, audit }) => kitchen.moveMeal(ctx, tx, input, audit),
);

export const saveEventAttendees = action(
  { name: 'event.attendees.save', scope: 'property', permission: 'event.manage', input: SaveAttendeesInput, idempotent: true },
  ({ ctx, tx, input, audit }) => attendees.saveAttendees(ctx, tx, input, audit),
);

export const importEventAttendees = action(
  { name: 'event.attendees.import', scope: 'property', permission: 'event.manage', input: ImportAttendeesInput, idempotent: true },
  ({ ctx, tx, input, audit }) => attendees.importAttendees(ctx, tx, input, audit),
);

export const linkEventGroup = action(
  { name: 'event.link_group', scope: 'property', permission: 'event.manage', input: LinkGroupInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.linkGroup(ctx, tx, input, audit),
);
