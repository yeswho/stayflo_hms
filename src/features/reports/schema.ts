// Report exports (FR-14.5, ARCHITECTURE §6.3, Unit 4.11). Imported by drizzle-kit through src/models/Schema.ts,
// so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { check, date, foreignKey, index, integer, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

/**
 * What an export holds (FR-14.5, FR-12.3): a report, `night_audit` (night audit's workbook of a closed day), or
 * `revenue`, the retired daily revenue report whose old exports stay downloadable (reports/model ExportName).
 */
export const reportNameEnum = pgEnum('report_name', ['revenue', 'occupancy', 'movements', 'in_house', 'payments', 'tax', 'trial_balance', 'channel_production', 'channel_reconciliation', 'sales_register', 'materialized_view', 'audit_trail', 'cbms_unsynced', 'ar_aging', 'night_audit', 'events', 'ap_aging', 'purchases', 'expenses', 'stock_on_hand', 'stock_movements', 'consumption', 'food_cost']);
export const exportFormatEnum = pgEnum('report_export_format', ['csv', 'xlsx']);
export const exportStatusEnum = pgEnum('report_export_status', ['pending', 'succeeded', 'failed']);

/**
 * One export of a report over a range, made by the `report.export` job and stored in S3 (`file_key`).
 * Requested from the reports page or by night audit's step 6; kept as the list of downloads.
 */
export const reportExport = pgTable(
  'report_export',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    report: reportNameEnum('report').notNull(),
    fromDate: date('from_date').notNull(),
    toDate: date('to_date').notNull(),
    format: exportFormatEnum('format').notNull(),
    /** The language of the column headings. */
    locale: text('locale').default('en').notNull(),
    status: exportStatusEnum('status').default('pending').notNull(),
    fileKey: text('file_key'),
    rowCount: integer('row_count'),
    bytes: integer('bytes'),
    error: text('error'),
    /** A user id, or `system` for night audit's exports. */
    requestedBy: text('requested_by').notNull(),
    nightAuditRunId: uuid('night_audit_run_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('report_export_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('report_export_property_created_idx').on(t.propertyId, t.createdAt),
    check('report_export_range', sql`${t.toDate} >= ${t.fromDate} and ${t.toDate} - ${t.fromDate} <= 366`),
    check('report_export_locale', sql`${t.locale} in ('en', 'ne')`),
    check('report_export_done', sql`(${t.status} = 'succeeded') = (${t.fileKey} is not null)`),
  ],
);
