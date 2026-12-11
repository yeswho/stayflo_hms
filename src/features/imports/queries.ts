import type { ImportMapping } from './fields';
import type { ImportEntity } from './model';
import type { OrgContext } from '@/server/tenant';
import { and, asc, desc, eq } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { can, canOnProperty } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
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
  error: importBatch.error,
  createdAt: importBatch.createdAt,
  updatedAt: importBatch.updatedAt,
};

function view(row: { counts: Record<string, number> | null; createdAt: Date; updatedAt: Date } & Omit<ImportBatchView, 'rows' | 'skippedEmpty' | 'createdAt' | 'updatedAt'>): ImportBatchView {
  const { counts, ...rest } = row;
  return { ...rest, rows: counts?.rows ?? null, skippedEmpty: counts?.skippedEmpty ?? null, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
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
      .select({ ...columns, columns: importBatch.columns, mapping: importBatch.mapping, templateId: importBatch.templateId, currency: property.currency })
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
    const { columns: headings, mapping, templateId, currency, ...batch } = row;
    return {
      batch: view(batch),
      columns: headings ?? [],
      preview,
      mapping: mapping as ImportMapping | null,
      templateId,
      currency,
      templates: templates as ImportTemplateView[],
    };
  });
}

/** Where this user may import: the active properties they hold import.manage on, and whether guests too. */
export function importTargets(ctx: OrgContext) {
  return withTenant(ctx, async (tx) => {
    const properties = await tx
      .select({ id: property.id, name: property.name, timezone: property.timezone })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.isActive, true)))
      .orderBy(asc(property.name));
    return {
      properties: properties.filter(p => canOnProperty(ctx, p.id, 'import.manage')).map(p => ({ id: p.id, name: p.name })),
      /** Times are shown in the group's first property's zone: organization pages have none of their own. */
      timezone: properties[0]?.timezone ?? 'Asia/Kathmandu',
      guests: can(ctx, 'import.manage'),
      storage: storageConfigured(),
    };
  });
}
