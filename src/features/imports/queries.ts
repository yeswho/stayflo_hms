import type { ImportMapping } from './fields';
import type { ImportEntity } from './model';
import type { ImportBlocker } from './schema';
import type { OrgContext } from '@/server/tenant';
import { and, asc, count, desc, eq, isNotNull, ne, or } from 'drizzle-orm';
import { groupCountry } from '@/features/tenancy';
import { property } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { can, canOnProperty } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { REPORT_STATUSES } from './model';
import { importBatch, importRow, importTemplate } from './schema';
import { mayImport } from './service/batches';
import 'server-only';

// Reads for /dashboard/imports (Units 6.1–6.2). A user sees the batches of the scopes they may import into.

/** How many staged rows the detail page shows, and the column mapper previews. */
const PREVIEW_ROWS = 20;

export type ImportBatchView = {
  id: string;
  entity: ImportEntity;
  propertyId: string | null;
  propertyName: string | null;
  status: typeof importBatch.$inferSelect.status;
  fileName: string;
  fileFormat: 'csv' | 'xlsx';
  fileBytes: number;
  rows: number | null;
  skippedEmpty: number | null;
  error: string | null;
  /** Every count the batch has: rows and skippedEmpty once read; valid, invalid, warnings and what will be created once checked. */
  counts: Record<string, number>;
  /** What stopped the last rollback (Unit 6.4); empty when nothing did. */
  blockers: ImportBlocker[];
  createdAt: string;
  updatedAt: string;
};

const columns = {
  id: importBatch.id,
  entity: importBatch.entity,
  propertyId: importBatch.propertyId,
  propertyName: property.name,
  status: importBatch.status,
  fileName: importBatch.fileName,
  fileFormat: importBatch.fileFormat,
  fileBytes: importBatch.fileBytes,
  counts: importBatch.counts,
  blockers: importBatch.blockers,
  error: importBatch.error,
  createdAt: importBatch.createdAt,
  updatedAt: importBatch.updatedAt,
};

function view(row: { counts: Record<string, number> | null; blockers: ImportBlocker[] | null; createdAt: Date; updatedAt: Date } & Omit<ImportBatchView, 'rows' | 'skippedEmpty' | 'blockers' | 'createdAt' | 'updatedAt'>): ImportBatchView {
  const { counts, blockers, ...rest } = row;
  return { ...rest, counts: counts ?? {}, blockers: blockers ?? [], rows: counts?.rows ?? null, skippedEmpty: counts?.skippedEmpty ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

/** The 100 newest batches this user may see, newest first. */
export function listImports(ctx: OrgContext): Promise<ImportBatchView[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select(columns)
      .from(importBatch)
      .leftJoin(property, and(eq(property.orgId, importBatch.orgId), eq(property.id, importBatch.propertyId)))
      .where(eq(importBatch.orgId, ctx.orgId))
      .orderBy(desc(importBatch.createdAt))
      .limit(100);
    return rows.filter(row => mayImport(ctx, row.propertyId)).map(view);
  });
}

export type ImportTemplateView = { id: string; name: string; mapping: ImportMapping };

/**
 * One batch, its column headings and first staged rows, its mapping, the property's currency (prices are
 * read in it) and the group's templates for its kind; null when missing or not this user's to see.
 */
export function getImport(ctx: OrgContext, batchId: string) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ ...columns, columns: importBatch.columns, mapping: importBatch.mapping, templateId: importBatch.templateId, currency: property.currency, country: property.country })
      .from(importBatch)
      .leftJoin(property, and(eq(property.orgId, importBatch.orgId), eq(property.id, importBatch.propertyId)))
      .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, batchId)));
    if (!row || !mayImport(ctx, row.propertyId)) {
      return null;
    }
    const preview = await tx
      .select({ rowNo: importRow.rowNo, cells: importRow.raw })
      .from(importRow)
      .where(and(eq(importRow.orgId, ctx.orgId), eq(importRow.batchId, batchId)))
      .orderBy(asc(importRow.rowNo))
      .limit(PREVIEW_ROWS);
    const templates = await tx
      .select({ id: importTemplate.id, name: importTemplate.name, mapping: importTemplate.mapping })
      .from(importTemplate)
      .where(and(eq(importTemplate.orgId, ctx.orgId), eq(importTemplate.entity, row.entity)))
      .orderBy(asc(importTemplate.name));
    const { columns: headings, mapping, templateId, currency, country, ...batch } = row;
    return {
      batch: view(batch),
      columns: headings ?? [],
      preview,
      mapping: mapping as ImportMapping | null,
      templateId,
      currency,
      country: row.propertyId ? country : await groupCountry(tx, ctx.orgId),
      templates: templates as ImportTemplateView[],
    };
  });
}

/** Where this user may import: the active properties they hold import.manage on, and whether guests too. */
export async function importTargets(ctx: OrgContext) {
  const storage = await storageConfigured(); // outside the transaction: it may read the storage targets
  return withTenant(ctx, async (tx) => {
    const properties = await tx
      .select({ id: property.id, name: property.name, timezone: property.timezone })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.isActive, true)))
      .orderBy(asc(property.name));
    return {
      properties: properties.filter(p => canOnProperty(ctx, p.id, 'import.manage')).map(p => ({ id: p.id, name: p.name })),
      /** Times are shown in the group's first property's zone: organization pages have none of their own. */
      timezone: properties[0]?.timezone ?? 'UTC',
      guests: can(ctx, 'import.manage'),
      storage,
    };
  });
}

export const REPORT_FILTERS = ['all', 'invalid', 'warnings'] as const;
export type ReportFilter = (typeof REPORT_FILTERS)[number];
const REPORT_PAGE = 50;

export type ReportRow = {
  rowNo: number;
  /** valid or invalid once checked; committed, skipped (linked to an existing record) or rolled_back after (Unit 6.4). */
  status: typeof importRow.$inferSelect.status;
  cells: string[];
  values: Record<string, unknown>;
  errors: Record<string, string>;
  warnings: Record<string, string>;
};

const filterOf = (filter: ReportFilter) => filter === 'invalid'
  ? eq(importRow.status, 'invalid')
  : filter === 'warnings' ? and(ne(importRow.status, 'invalid'), isNotNull(importRow.warnings)) : undefined;

/**
 * One page of a checked batch's rows (Unit 6.3): all of them, those that won't be imported, or those with
 * a warning, in sheet order. Null when the batch is missing or not this user's to see.
 */
export function importReport(ctx: OrgContext, batchId: string, filter: ReportFilter, page: number) {
  return withTenant(ctx, async (tx) => {
    const [batch] = await tx
      .select({ propertyId: importBatch.propertyId })
      .from(importBatch)
      .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, batchId)));
    if (!batch || !mayImport(ctx, batch.propertyId)) {
      return null;
    }
    const where = and(eq(importRow.orgId, ctx.orgId), eq(importRow.batchId, batchId), filterOf(filter));
    const [{ total } = { total: 0 }] = await tx.select({ total: count() }).from(importRow).where(where);
    const pages = Math.max(1, Math.ceil(total / REPORT_PAGE));
    const current = Math.min(Math.max(1, page), pages);
    const rows = await tx
      .select({ rowNo: importRow.rowNo, status: importRow.status, cells: importRow.raw, values: importRow.mapped, errors: importRow.errors, warnings: importRow.warnings })
      .from(importRow)
      .where(where)
      .orderBy(asc(importRow.rowNo))
      .limit(REPORT_PAGE)
      .offset((current - 1) * REPORT_PAGE);
    return {
      filter,
      page: current,
      pages,
      total,
      first: total === 0 ? 0 : (current - 1) * REPORT_PAGE + 1,
      rows: rows.map(row => ({ rowNo: row.rowNo, status: row.status, cells: row.cells, values: row.values ?? {}, errors: row.errors ?? {}, warnings: row.warnings ?? {} })) as ReportRow[],
    };
  });
}

/** Every row of a checked batch that won't be imported or has a warning, for the problems file. */
export function importProblemRows(ctx: OrgContext, batchId: string) {
  return withTenant(ctx, async (tx) => {
    const [batch] = await tx
      .select({ propertyId: importBatch.propertyId, entity: importBatch.entity, fileName: importBatch.fileName, columns: importBatch.columns, status: importBatch.status })
      .from(importBatch)
      .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, batchId)));
    if (!batch || !mayImport(ctx, batch.propertyId) || !(REPORT_STATUSES as readonly string[]).includes(batch.status)) {
      return null;
    }
    const rows = await tx
      .select({ rowNo: importRow.rowNo, cells: importRow.raw, errors: importRow.errors, warnings: importRow.warnings })
      .from(importRow)
      .where(and(eq(importRow.orgId, ctx.orgId), eq(importRow.batchId, batchId), or(eq(importRow.status, 'invalid'), isNotNull(importRow.warnings))))
      .orderBy(asc(importRow.rowNo));
    return { entity: batch.entity, fileName: batch.fileName, columns: batch.columns ?? [], rows };
  });
}
