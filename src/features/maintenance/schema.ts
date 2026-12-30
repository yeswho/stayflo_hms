// Maintenance tables (ARCHITECTURE §6.3 "Housekeeping"). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { venue } from '../events/schema';
import { hkTask } from '../housekeeping/schema';
import { room } from '../inventory/schema';
import { roomAssignment } from '../reservations/schema';
import { property } from '../tenancy/schema';

export const maintenancePriorityEnum = pgEnum('maintenance_priority', ['low', 'normal', 'high', 'urgent']);
export const maintenanceStatusEnum = pgEnum('maintenance_status', ['open', 'in_progress', 'resolved', 'closed']);

/**
 * Something to fix (PRD FR-9.4, Unit 3.3): in a room or on an asset elsewhere (the lift, the boiler),
 * with a priority, an assignee and a status. A ticket on a room can take it out of order: the block is a
 * normal room block (Unit 2.4), linked here and ended when the ticket is resolved or closed. Never
 * deleted: a ticket not needed is closed.
 */
export const maintenanceTicket = pgTable(
  'maintenance_ticket',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomId: uuid('room_id'),
    /** A fault in an event venue, and the item of its equipment it is about (Settings → Venues). */
    venueId: uuid('venue_id'),
    /** Set to null if the item is taken off the venue (FK in migration 0131); `asset` keeps its name. */
    venueEquipmentId: uuid('venue_equipment_id'),
    asset: text('asset'),
    title: text('title').notNull(),
    description: text('description'),
    priority: maintenancePriorityEnum('priority').default('normal').notNull(),
    status: maintenanceStatusEnum('status').default('open').notNull(),
    assignedTo: text('assigned_to'),
    // The out-of-order block this ticket put on its room, if any
    blockAssignmentId: uuid('block_assignment_id'),
    // The housekeeping task whose reported issue opened it, if any
    hkTaskId: uuid('hk_task_id'),
    createdBy: text('created_by').notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'maintenance_ticket_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    foreignKey({ name: 'maintenance_ticket_venue_fk', columns: [t.orgId, t.propertyId, t.venueId], foreignColumns: [venue.orgId, venue.propertyId, venue.id] }),
    index('maintenance_ticket_venue_idx').on(t.venueId).where(sql`${t.venueId} is not null`),
    foreignKey({ name: 'maintenance_ticket_block_fk', columns: [t.orgId, t.propertyId, t.blockAssignmentId], foreignColumns: [roomAssignment.orgId, roomAssignment.propertyId, roomAssignment.id] }),
    foreignKey({ name: 'maintenance_ticket_hk_task_fk', columns: [t.orgId, t.propertyId, t.hkTaskId], foreignColumns: [hkTask.orgId, hkTask.propertyId, hkTask.id] }),
    // One ticket per reported task issue
    unique('maintenance_ticket_hk_task_unique').on(t.hkTaskId),
    index('maintenance_ticket_property_status_idx').on(t.propertyId, t.status),
    check('maintenance_ticket_target', sql`${t.roomId} is not null or ${t.asset} is not null or ${t.venueId} is not null`),
    check('maintenance_ticket_venue_item', sql`${t.venueEquipmentId} is null or ${t.venueId} is not null`),
    check('maintenance_ticket_block_room', sql`${t.blockAssignmentId} is null or ${t.roomId} is not null`),
    check('maintenance_ticket_title', sql`length(trim(${t.title})) between 3 and 120`),
    check('maintenance_ticket_resolved', sql`${t.status} <> 'resolved' or ${t.resolvedAt} is not null`),
    check('maintenance_ticket_closed', sql`(${t.status} = 'closed') = (${t.closedAt} is not null)`),
  ],
);
