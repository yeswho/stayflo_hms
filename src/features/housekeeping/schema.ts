// Housekeeping tables (ARCHITECTURE §6.3 "Housekeeping"). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { room } from '../inventory/schema';

export const hkTaskTypeEnum = pgEnum('hk_task_type', ['departure', 'stayover', 'inspection', 'turndown']);
export const hkTaskStatusEnum = pgEnum('hk_task_status', ['pending', 'in_progress', 'done', 'inspected', 'skipped']);

/**
 * A housekeeping job on one room for one business date (PRD FR-9.2, FR-9.3, Unit 3.2): cleaning a
 * departure, servicing a stayover, or inspecting a room before an arrival. One per room, date and type,
 * so generating a day twice adds nothing. Never deleted: a job not done is skipped, with a note.
 */
export const hkTask = pgTable(
  'hk_task',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomId: uuid('room_id').notNull(),
    businessDate: date('business_date').notNull(),
    type: hkTaskTypeEnum('type').notNull(),
    // The Clerk user doing it; null until a supervisor assigns it
    assignedTo: text('assigned_to'),
    status: hkTaskStatusEnum('status').default('pending').notNull(),
    // The supervisor's note (e.g. why it was skipped)
    notes: text('notes'),
    // What the attendant found that needs maintenance (FR-9.3); tickets arrive in Unit 3.3
    issue: text('issue'),
    issueAt: timestamp('issue_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    // Who finished it; null on tasks finished before this was kept
    finishedBy: text('finished_by'),
    // Closed by a supervisor moving the room to clean or inspected on the Room board, not worked as a task
    finishedOnBoard: boolean('finished_on_board').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ name: 'hk_task_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    unique('hk_task_room_date_type_unique').on(t.roomId, t.businessDate, t.type),
    // Composite FK target for the ticket an attendant's issue opens (Unit 3.3)
    unique('hk_task_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('hk_task_property_date_assignee_idx').on(t.propertyId, t.businessDate, t.assignedTo),
    check('hk_task_started', sql`${t.status} = 'pending' or ${t.status} = 'skipped' or ${t.startedAt} is not null`),
    check('hk_task_finished', sql`(${t.status} in ('done', 'inspected')) = (${t.finishedAt} is not null)`),
    check('hk_task_issue', sql`(${t.issue} is null) = (${t.issueAt} is null) and (${t.issue} is null or length(${t.issue}) between 3 and 500)`),
  ],
);
