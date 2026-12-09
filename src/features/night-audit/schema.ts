// Night audit tables (ARCHITECTURE §6.3 "Finance", §7.3; Units 4.9–4.10). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { date, foreignKey, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { businessDay, property } from '../tenancy/schema';

export const nightAuditTriggerEnum = pgEnum('night_audit_trigger', ['manual', 'scheduled']);
export const nightAuditRunStatusEnum = pgEnum('night_audit_run_status', ['pending', 'running', 'succeeded', 'failed']);
/** The steps of a run, in order (ARCHITECTURE §7.3). */
export const nightAuditStepEnum = pgEnum('night_audit_step_name', ['no_shows', 'room_charges', 'journal', 'statistics', 'close_day', 'exports']);
export const nightAuditStepStatusEnum = pgEnum('night_audit_step_status', ['pending', 'running', 'succeeded', 'failed']);
/** What a pre-check lists (FR-14.1). */
export const precheckEnum = pgEnum('night_audit_precheck', ['arrival', 'departure', 'house_folio', 'payment_intent']);

/**
 * One night audit of a business date (Unit 4.10 starts and runs it). At most one pending, running or
 * succeeded run per day; a failed run stays as history next to its retry.
 */
export const nightAuditRun = pgTable(
  'night_audit_run',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    businessDate: date('business_date').notNull(),
    trigger: nightAuditTriggerEnum('trigger').notNull(),
    status: nightAuditRunStatusEnum('status').default('pending').notNull(),
    startedBy: text('started_by').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    error: text('error'),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'night_audit_run_day_fk', columns: [t.propertyId, t.businessDate], foreignColumns: [businessDay.propertyId, businessDay.businessDate] }),
    unique('night_audit_run_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('night_audit_run_one_per_day').on(t.propertyId, t.businessDate).where(sql`${t.status} in ('pending', 'running', 'succeeded')`),
  ],
);

/** A step of a run: its state, attempts and what it did (idempotent; a retry resumes at the failed step). */
export const nightAuditStep = pgTable(
  'night_audit_step',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    runId: uuid('run_id').notNull(),
    step: nightAuditStepEnum('step').notNull(),
    status: nightAuditStepStatusEnum('status').default('pending').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    output: jsonb('output').$type<Record<string, unknown>>(),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  t => [
    primaryKey({ columns: [t.runId, t.step] }),
    foreignKey({ name: 'night_audit_step_run_fk', columns: [t.orgId, t.propertyId, t.runId], foreignColumns: [nightAuditRun.orgId, nightAuditRun.propertyId, nightAuditRun.id] }),
  ],
);

/**
 * A pre-check item someone chose to leave for the audit (FR-14.1), e.g. an arrival the audit should mark
 * a no-show. Per business date, item and check; append-only.
 */
export const nightAuditAck = pgTable(
  'night_audit_ack',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    businessDate: date('business_date').notNull(),
    check: precheckEnum('check').notNull(),
    itemId: uuid('item_id').notNull(),
    note: text('note'),
    acknowledgedBy: text('acknowledged_by').notNull(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.businessDate, t.check, t.itemId] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'night_audit_ack_day_fk', columns: [t.propertyId, t.businessDate], foreignColumns: [businessDay.propertyId, businessDay.businessDate] }),
  ],
);
