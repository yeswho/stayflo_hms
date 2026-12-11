import type { ImportMapping } from '../fields';
import type { SaveMappingData, SaveTemplateData, ValidateImportData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can } from '@/server/rbac';
import { checkMapping, IMPORT_FIELDS } from '../fields';
import { MAPPABLE_STATUSES } from '../model';
import { importBatch, importTemplate } from '../schema';
import { mayImport } from './batches';
import { resetRows } from './validate';
import 'server-only';

// Column mapping and templates (FR-15.2, ARCHITECTURE §7.2, Unit 6.2). A batch's mapping says which heading
// feeds which field; a template keeps one for the next file from the same system. Rows are mapped and checked
// against it when the batch is validated (Unit 6.3).

type Audit = (entry: AuditEntry) => Promise<void>;

/** A batch's counts as the parse left them, without a previous check's. */
const parsedCounts = (counts: Record<string, number>) => ({ rows: counts.rows ?? 0, skippedEmpty: counts.skippedEmpty ?? 0 });

const fieldErrors = (errors: Record<string, string[]>) => new DomainError('VALIDATION_ERROR', 'Some fields aren\'t matched correctly.', { fieldErrors: errors });

/** Saves a parsed batch's mapping. It must cover every required field with a column of this file. */
export async function saveMapping(ctx: OrgContext, tx: DbExecutor, input: SaveMappingData, audit: Audit) {
  const [batch] = await tx
    .select({ id: importBatch.id, propertyId: importBatch.propertyId, entity: importBatch.entity, status: importBatch.status, columns: importBatch.columns, mapping: importBatch.mapping, counts: importBatch.counts })
    .from(importBatch)
    .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, input.batchId)))
    .for('update');
  if (!batch || !mayImport(ctx, batch.propertyId)) {
    throw new DomainError('NOT_FOUND', 'There is no such import.');
  }
  if (!(MAPPABLE_STATUSES as readonly string[]).includes(batch.status)) {
    throw new DomainError('CONFLICT', 'This import can\'t be mapped now.', { fieldErrors: { batchId: [batch.status] } });
  }
  const { mapping, errors } = checkMapping(batch.entity, input.mapping, { columns: batch.columns ?? [], complete: true });
  if (Object.keys(errors).length > 0) {
    throw fieldErrors(errors);
  }
  if (input.templateId) {
    const [template] = await tx
      .select({ id: importTemplate.id })
      .from(importTemplate)
      .where(and(eq(importTemplate.orgId, ctx.orgId), eq(importTemplate.id, input.templateId), eq(importTemplate.entity, batch.entity)));
    if (!template) {
      throw new DomainError('VALIDATION_ERROR', 'There is no such template.', { fieldErrors: { templateId: ['unknown'] } });
    }
  }
  await tx
    .update(importBatch)
    .set({ mapping, templateId: input.templateId, status: 'parsed', counts: parsedCounts(batch.counts), updatedAt: new Date() })
    .where(eq(importBatch.id, batch.id));
  await resetRows(tx, ctx.orgId, batch.id);
  await audit({ action: 'import.map', entityType: 'import_batch', entityId: batch.id, before: { mapping: batch.mapping, status: batch.status }, after: { mapping, templateId: input.templateId } });
  return { batchId: batch.id };
}

/**
 * Saves a mapping as a template of the group, or over the one of the same name (case aside). A template may
 * leave fields out; its columns are headings, matched by name in the next file.
 */
export async function saveTemplate(ctx: OrgContext, tx: DbExecutor, input: SaveTemplateData, audit: Audit) {
  const { mapping, errors } = checkMapping(input.entity, input.mapping, { complete: false });
  if (Object.keys(errors).length > 0) {
    throw fieldErrors(errors);
  }
  if (Object.keys(mapping).length === 0) {
    throw new DomainError('VALIDATION_ERROR', 'Match at least one column first.', { fieldErrors: { mapping: ['empty'] } });
  }
  const [existing] = await tx
    .select({ id: importTemplate.id, mapping: importTemplate.mapping })
    .from(importTemplate)
    .where(and(eq(importTemplate.orgId, ctx.orgId), eq(importTemplate.entity, input.entity), sql`lower(${importTemplate.name}) = lower(${input.name})`))
    .for('update');
  if (existing) {
    await tx.update(importTemplate).set({ name: input.name, mapping, updatedAt: new Date() }).where(eq(importTemplate.id, existing.id));
    await audit({ action: 'import.template.save', entityType: 'import_template', entityId: existing.id, before: { mapping: existing.mapping }, after: { name: input.name, mapping } });
    return { templateId: existing.id, replaced: true };
  }
  const [row] = await tx
    .insert(importTemplate)
    .values({ orgId: ctx.orgId, entity: input.entity, name: input.name, mapping, createdBy: ctx.userId })
    .returning({ id: importTemplate.id });
  await audit({ action: 'import.template.save', entityType: 'import_template', entityId: row!.id, after: { entity: input.entity, name: input.name, mapping } });
  return { templateId: row!.id, replaced: false };
}

/**
 * Queues the check of every row (`import.validate`) for a mapped batch, read or checked before. Personal ID
 * numbers are imported only by someone who may see them (`guest.pii.read`).
 */
export async function startValidation(ctx: OrgContext, tx: DbExecutor, input: ValidateImportData, audit: Audit) {
  const [batch] = await tx
    .select({ id: importBatch.id, propertyId: importBatch.propertyId, entity: importBatch.entity, status: importBatch.status, mapping: importBatch.mapping, counts: importBatch.counts })
    .from(importBatch)
    .where(and(eq(importBatch.orgId, ctx.orgId), eq(importBatch.id, input.batchId)))
    .for('update');
  if (!batch || !mayImport(ctx, batch.propertyId)) {
    throw new DomainError('NOT_FOUND', 'There is no such import.');
  }
  if (!(MAPPABLE_STATUSES as readonly string[]).includes(batch.status) || !batch.mapping) {
    throw new DomainError('CONFLICT', 'Match the columns first.', { fieldErrors: { batchId: [batch.mapping ? batch.status : 'unmapped'] } });
  }
  const mapping = batch.mapping as ImportMapping;
  const pii = IMPORT_FIELDS[batch.entity].filter(field => field.pii && mapping[field.key]).map(field => field.key);
  if (pii.length > 0 && !can(ctx, 'guest.pii.read')) {
    throw new DomainError('FORBIDDEN', 'You can\'t import ID document numbers.', { fieldErrors: Object.fromEntries(pii.map(key => [key, ['pii']])) });
  }
  await resetRows(tx, ctx.orgId, batch.id);
  await tx.update(importBatch).set({ status: 'validating', counts: parsedCounts(batch.counts), updatedAt: new Date() }).where(eq(importBatch.id, batch.id));
  await emit(tx, 'import.validate', { batchId: batch.id });
  await audit({ action: 'import.validate', entityType: 'import_batch', entityId: batch.id, before: { status: batch.status }, after: { status: 'validating' } });
  return { batchId: batch.id };
}
