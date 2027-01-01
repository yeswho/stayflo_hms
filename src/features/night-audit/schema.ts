// Night audit tables (ARCHITECTURE §6.3 "Finance", §7.3; Units 4.9–4.10). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, check, date, foreignKey, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { businessDay, property } from '../tenancy/schema';

export const nightAuditTriggerEnum = pgEnum('night_audit_trigger', ['manual', 'scheduled']);
export const nightAuditRunStatusEnum = pgEnum('night_audit_run_status', ['pending', 'running', 'succeeded', 'failed']);
/** The steps of a run, in order (ARCHITECTURE §7.3). */
export const nightAuditStepEnum = pgEnum('night_audit_step_name', ['no_shows', 'room_charges', 'journal', 'statistics', 'close_day', 'exports']);
export const nightAuditStepStatusEnum = pgEnum('night_audit_step_status', ['pending', 'running', 'succeeded', 'failed']);
/** What a pre-check lists (FR-14.1). */
export const precheckEnum = pgEnum('night_audit_precheck', ['arrival', 'departure', 'house_folio', 'payment_intent', 'kitchen_order', 'expense_waiting', 'cash_count']);

/**
 * One night audit of a business date (Unit 4.10 starts and runs it). At most one pending, running or
 * succeeded run per day. A failed run is retried in place: it goes back to running from its failed step.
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
    /** Pre-check items a scheduled run acknowledged itself (FR-14.3): shown on the run as a flag. */
    autoAcknowledged: integer('auto_acknowledged').default(0).notNull(),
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

/**
 * A closed day's statistics (FR-14.2, ARCHITECTURE §6.3), written by the audit's statistics step.
 * Rewritten if the step runs again; minor units in the property currency, occupancy in basis points.
 */
export const dailyStat = pgTable(
  'daily_stat',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    businessDate: date('business_date').notNull(),
    roomsAvailable: integer('rooms_available').notNull(),
    roomsSold: integer('rooms_sold').notNull(),
    roomRevenueMinor: bigint('room_revenue_minor', { mode: 'bigint' }).notNull(),
    occupancyBps: integer('occupancy_bps').notNull(),
    adrMinor: bigint('adr_minor', { mode: 'bigint' }).notNull(),
    revparMinor: bigint('revpar_minor', { mode: 'bigint' }).notNull(),
    arrivals: integer('arrivals').notNull(),
    departures: integer('departures').notNull(),
    noShows: integer('no_shows').notNull(),
    /** Money out (Unit 15.3): expenses journaled that day less reversals, with their VAT; 0 for days closed before. */
    expensesMinor: bigint('expenses_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    /** Purchase bills recorded that day (with VAT), less credit notes and cancellations. */
    billsMinor: bigint('bills_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    /** What vendors were paid that day (before TDS withheld). */
    vendorPaidMinor: bigint('vendor_paid_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    computedAt: timestamp('computed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.businessDate] }),
    foreignKey({ name: 'daily_stat_day_fk', columns: [t.propertyId, t.businessDate], foreignColumns: [businessDay.propertyId, businessDay.businessDate] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('daily_stat_counts', sql`${t.roomsAvailable} >= 0 and ${t.roomsSold} >= 0 and ${t.arrivals} >= 0 and ${t.departures} >= 0 and ${t.noShows} >= 0 and ${t.occupancyBps} >= 0`),
  ],
);
