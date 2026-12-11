// Data migration engine (FR-15, ARCHITECTURE §6.3 "Imports", §7.2, ADR-019; Unit 6.1). Imported by drizzle-kit
// through src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

/** What a batch imports. Guests are group-shared, so a guest batch has no property. */
export const importEntityEnum = pgEnum('import_entity', ['rooms', 'guests', 'reservations', 'menu_items']);
export const importFileFormatEnum = pgEnum('import_file_format', ['csv', 'xlsx']);

/**
 * A batch's life (§7.2): uploaded → (parse) → parsed → mapped and validated (6.2–6.3) → committing →
 * committed → rolling_back → rolled_back. `failed` ends a batch the engine couldn't go on with; `discarded`
 * ends one the user dropped. Both free the (property, entity) slot for a new batch.
 */
export const importBatchStatusEnum = pgEnum('import_batch_status', [
  'uploaded',
  'parsing',
  'parsed',
  'validating',
  'validated',
  'committing',
  'committed',
  'rolling_back',
  'rolled_back',
  'failed',
  'discarded',
]);
export const importRowStatusEnum = pgEnum('import_row_status', ['pending', 'valid', 'invalid', 'committed', 'skipped', 'rolled_back']);

/**
 * A saved column mapping (Unit 6.2): which heading of a file feeds which field, with its options, so the next
 * export from the same old system maps in one click. Group-wide per entity; names are unique case-insensitively.
 */
export const importTemplate = pgTable(
  'import_template',
  {
    orgId: text('org_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    entity: importEntityEnum('entity').notNull(),
    name: text('name').notNull(),
    /** `{ field: { column: heading, format? } }`, the same shape as `import_batch.mapping` (model `ImportMapping`). */
    mapping: jsonb('mapping').$type<Record<string, { column: string; format?: string }>>().notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    unique('import_template_org_id_unique').on(t.orgId, t.id),
    uniqueIndex('import_template_name_unique').on(t.orgId, t.entity, sql`lower(${t.name})`),
    check('import_template_name', sql`length(${t.name}) between 1 and 80`),
  ],
);

export type ImportActor = {
  userId: string;
  orgRole: string | null;
  impersonatorUserId: string | null;
  grants: { propertyId: string; role: string }[];
};

/** Something the batch created that has been used since, so a rollback would lose real work. */
export type ImportBlocker = { kind: string; id: string; label: string; reason: string; rowNo: number | null };

/** One uploaded file being imported. The file itself stays in S3 (`file_key`); its rows are staged in import_row. */
export const importBatch = pgTable(
  'import_batch',
  {
    orgId: text('org_id').notNull(),
    /** Null for guests (group-shared); the target property for every other entity. */
    propertyId: uuid('property_id'),
    id: uuid('id').defaultRandom().primaryKey(),
    entity: importEntityEnum('entity').notNull(),
    status: importBatchStatusEnum('status').default('uploaded').notNull(),
    fileKey: text('file_key').notNull(),
    /** The name the user's file had, for the list; never used as a path. */
    fileName: text('file_name').notNull(),
    fileFormat: importFileFormatEnum('file_format').notNull(),
    fileBytes: integer('file_bytes').notNull(),
    /** The template the mapping was last applied from or saved as, if any (Unit 6.2). */
    templateId: uuid('template_id'),
    /** Which column feeds which field (Unit 6.2), as in import_template.mapping; null until mapped. */
    mapping: jsonb('mapping').$type<Record<string, { column: string; format?: string }>>(),
    /** The file's column headings in order, as parsed (blank or repeated ones get a "Column N" name). */
    columns: jsonb('columns').$type<string[]>(),
    /** Row counts by stage, e.g. `{ "rows": 812, "skippedEmpty": 3 }` once parsed. */
    counts: jsonb('counts').$type<Record<string, number>>().default({}).notNull(),
    /** Why a batch failed: a short code the UI translates (`too_many_rows`, `no_header`, `unreadable`, …). */
    error: text('error'),
    /**
     * Who commits or rolls the batch back (Unit 6.4), as the action saw them: the worker runs the domain
     * services as this user, with these roles, so an import can do no more than its user could by hand.
     */
    actor: jsonb('actor').$type<ImportActor>(),
    /** Why the last rollback was refused (Unit 6.4): what has been used since the import. Null otherwise. */
    blockers: jsonb('blockers').$type<ImportBlocker[]>(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ columns: [t.orgId, t.templateId], foreignColumns: [importTemplate.orgId, importTemplate.id] }),
    unique('import_batch_org_id_unique').on(t.orgId, t.id),
    index('import_batch_org_created_idx').on(t.orgId, t.createdAt),
    check('import_batch_property_scope', sql`(${t.entity} = 'guests') = (${t.propertyId} is null)`),
    check('import_batch_file_name', sql`length(${t.fileName}) between 1 and 255`),
    check('import_batch_file_bytes', sql`${t.fileBytes} > 0`),
    check('import_batch_failed_error', sql`(${t.status} = 'failed') = (${t.error} is not null)`),
  ],
);

/**
 * One data row of a batch's file. `row_no` is the row's number in the spreadsheet (the header is row 1), so
 * errors point at the line the user sees. `raw` holds the cells as text, in `import_batch.columns` order.
 */
export const importRow = pgTable(
  'import_row',
  {
    orgId: text('org_id').notNull(),
    batchId: uuid('batch_id').notNull(),
    rowNo: integer('row_no').notNull(),
    raw: jsonb('raw').$type<string[]>().notNull(),
    /** The row's values through the batch's mapping, as validated (Unit 6.3): what a commit writes. */
    mapped: jsonb('mapped').$type<Record<string, unknown>>(),
    status: importRowStatusEnum('status').default('pending').notNull(),
    /** Why the row can't be imported, by field: `{ price: 'price_decimals' }` (Unit 6.3). */
    errors: jsonb('errors').$type<Record<string, string>>(),
    /** What the user should know but doesn't block it, by field: `{ email: 'existing_guest' }` (Unit 6.3). */
    warnings: jsonb('warnings').$type<Record<string, string>>(),
    targetId: uuid('target_id'),
  },
  t => [
    primaryKey({ columns: [t.batchId, t.rowNo] }),
    foreignKey({ columns: [t.orgId, t.batchId], foreignColumns: [importBatch.orgId, importBatch.id] }).onDelete('cascade'),
    index('import_row_batch_status_idx').on(t.batchId, t.status),
    check('import_row_no', sql`${t.rowNo} >= 2`),
  ],
);
