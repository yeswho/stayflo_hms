import type { CreateImportData, DiscardImportData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { property } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can, canOnProperty } from '@/server/rbac';
import { getObjectBytes, isOwnKey, objectSize, storageConfigured } from '@/server/storage';
import { ACTIVE_STATUSES, DISCARDABLE_STATUSES, XLSX_TYPE } from '../model';
import { importBatch, importRow } from '../schema';
import { ParseError, parseFile } from './parse';
import 'server-only';

// Import batches (FR-15.1, ARCHITECTURE §7.2, Unit 6.1): the browser uploads the file straight to S3, a batch
// is opened for it, and the `import.parse` job stages its rows. Mapping, validation and commit follow (6.2–6.4).

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string | null };

/** Rows staged per insert: one statement stays well under Postgres' parameter limit. */
const CHUNK = 1_000;

/**
 * Whether the user may import into this scope: `import.manage` on the property, or for guests (group-shared,
 * no property) on any property. Org admins always may.
 */
export function mayImport(ctx: OrgContext, propertyId: string | null) {
  return propertyId === null ? can(ctx, 'import.manage') : canOnProperty(ctx, propertyId, 'import.manage');
}

async function requireStorage() {
  if (!(await storageConfigured())) {
    throw new DomainError('CONFLICT', 'File storage isn\'t set up, so files can\'t be imported yet.', { fieldErrors: { fileKey: ['storage'] } });
  }
}

/** The batch holding this scope's slot (one in progress per property and entity), if any. */
async function activeBatch(tx: DbExecutor, scope: Scope, entity: CreateImportData['entity']) {
  const [row] = await tx
    .select({ id: importBatch.id })
    .from(importBatch)
    .where(and(
      eq(importBatch.orgId, scope.orgId),
      eq(importBatch.entity, entity),
      scope.propertyId === null ? isNull(importBatch.propertyId) : eq(importBatch.propertyId, scope.propertyId),
      inArray(importBatch.status, [...ACTIVE_STATUSES]),
    ))
    .limit(1);
  return row?.id ?? null;
}

/**
 * Opens a batch for a file the browser has uploaded: the key must be one this scope was given, and the
 * object must be in the bucket at the size announced (an interrupted upload is refused). Queues the parse.
 */
export async function createImport(ctx: OrgContext, tx: DbExecutor, input: CreateImportData, audit: Audit) {
  if (!mayImport(ctx, input.propertyId)) {
    throw new DomainError('FORBIDDEN', 'You can\'t import into this property.');
  }
  const scope: Scope = { orgId: ctx.orgId, propertyId: input.propertyId };
  if (input.propertyId !== null) {
    const [target] = await tx
      .select({ id: property.id })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.id, input.propertyId), eq(property.isActive, true)));
    if (!target) {
      throw new DomainError('NOT_FOUND', 'There is no such property.', { fieldErrors: { propertyId: ['unknown'] } });
    }
  }
  await requireStorage();
  const format = input.contentType === XLSX_TYPE ? 'xlsx' : 'csv';
  if (!isOwnKey(scope, 'import_file', input.fileKey) || !input.fileKey.endsWith(`.${format}`)) {
    throw new DomainError('VALIDATION_ERROR', 'This upload doesn\'t belong here.', { fieldErrors: { fileKey: ['invalid'] } });
  }
  const size = await objectSize(scope, 'import_file', input.fileKey);
  if (size !== input.bytes) {
    throw new DomainError('CONFLICT', 'The file didn\'t finish uploading. Try again.', { fieldErrors: { fileKey: [size === null ? 'missing' : 'size'] } });
  }
  const busy = await activeBatch(tx, scope, input.entity);
  if (busy) {
    throw new DomainError('CONFLICT', 'An import of this kind is already in progress here.', { fieldErrors: { entity: ['busy'], batchId: [busy] } });
  }
  const [row] = await tx
    .insert(importBatch)
    .values({
      ...scope,
      entity: input.entity,
      fileKey: input.fileKey,
      fileName: input.fileName,
      fileFormat: format,
      fileBytes: input.bytes,
      createdBy: ctx.userId,
    })
    .returning({ id: importBatch.id });
  await emit(tx, 'import.parse', { batchId: row!.id });
  await audit({ action: 'import.create', entityType: 'import_batch', entityId: row!.id, after: { entity: input.entity, propertyId: input.propertyId, file: input.fileName, bytes: input.bytes } });
  return { batchId: row!.id };
}

/** Drops a batch that hasn't written anything yet: its staged rows go, the batch stays as `discarded`. */
export async function discardImport(ctx: OrgContext, tx: DbExecutor, input: DiscardImportData, audit: Audit) {
  const [batch] = await tx
    .select({ id: importBatch.id, propertyId: importBatch.propertyId, status: importBatch.status, entity: importBatch.entity })
    .from(importBatch)
    .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, input.batchId)))
    .for('update');
  if (!batch || !mayImport(ctx, batch.propertyId)) {
    throw new DomainError('NOT_FOUND', 'There is no such import.');
  }
  if (!(DISCARDABLE_STATUSES as readonly string[]).includes(batch.status)) {
    throw new DomainError('CONFLICT', 'This import has already written data; roll it back instead.', { fieldErrors: { batchId: [batch.status] } });
  }
  await tx.delete(importRow).where(and(eq(importRow.orgId, ctx.orgId), eq(importRow.batchId, batch.id)));
  await tx.update(importBatch).set({ status: 'discarded', updatedAt: new Date() }).where(eq(importBatch.id, batch.id));
  await audit({ action: 'import.discard', entityType: 'import_batch', entityId: batch.id, before: { status: batch.status }, after: { status: 'discarded' } });
  return { batchId: batch.id };
}

/**
 * `import.parse` job: reads the batch's file from S3 and stages one import_row per data row, all in the job's
 * transaction, so a retry starts clean. A file the engine can't read ends the batch as `failed` with a code
 * the page explains; an outage (S3, the database) throws, and the job is retried.
 */
export async function parseBatch(tx: DbExecutor, orgId: string, batchId: string) {
  const [batch] = await tx
    .select()
    .from(importBatch)
    .where(and(eq(importBatch.orgId, orgId), eq(importBatch.id, batchId)))
    .for('update');
  if (!batch || batch.status !== 'uploaded') {
    return { batchId, skipped: batch?.status ?? 'missing' };
  }
  const scope: Scope = { orgId, propertyId: batch.propertyId };
  const fail = async (error: string) => {
    await tx.delete(importRow).where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId)));
    await tx.update(importBatch).set({ status: 'failed', error, updatedAt: new Date() }).where(eq(importBatch.id, batchId));
    return { batchId, failed: error };
  };
  if (!(await storageConfigured())) {
    return fail('storage');
  }
  if (await objectSize(scope, 'import_file', batch.fileKey) === null) {
    return fail('file_missing');
  }
  let sheet;
  try {
    sheet = await parseFile(await getObjectBytes(scope, 'import_file', batch.fileKey), batch.fileFormat);
  } catch (error) {
    if (error instanceof ParseError) {
      return fail(error.code);
    }
    throw error;
  }
  await tx.delete(importRow).where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId)));
  for (let start = 0; start < sheet.rows.length; start += CHUNK) {
    await tx.insert(importRow).values(sheet.rows.slice(start, start + CHUNK).map(row => ({ orgId, batchId, rowNo: row.rowNo, raw: row.cells })));
  }
  await tx
    .update(importBatch)
    .set({ status: 'parsed', columns: sheet.columns, counts: { rows: sheet.rows.length, skippedEmpty: sheet.skippedEmpty }, updatedAt: new Date() })
    .where(eq(importBatch.id, batchId));
  return { batchId, rows: sheet.rows.length };
}
