import type { SaveMappingData, SaveTemplateData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { checkMapping } from '../fields';
import { MAPPABLE_STATUSES } from '../model';
import { importBatch, importTemplate } from '../schema';
import { mayImport } from './batches';
import 'server-only';

// Column mapping and templates (FR-15.2, ARCHITECTURE §7.2, Unit 6.2). A batch's mapping says which heading
// feeds which field; a template keeps one for the next file from the same system. Rows are mapped and checked
// against it when the batch is validated (Unit 6.3).

type Audit = (entry: AuditEntry) => Promise<void>;

const fieldErrors = (errors: Record<string, string[]>) => new DomainError('VALIDATION_ERROR', 'Some fields aren\'t matched correctly.', { fieldErrors: errors });

/** Saves a parsed batch's mapping. It must cover every required field with a column of this file. */
export async function saveMapping(ctx: OrgContext, tx: DbExecutor, input: SaveMappingData, audit: Audit) {
  const [batch] = await tx
    .select({ id: importBatch.id, propertyId: importBatch.propertyId, entity: importBatch.entity, status: importBatch.status, columns: importBatch.columns, mapping: importBatch.mapping })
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
    .set({ mapping, templateId: input.templateId, status: 'parsed', updatedAt: new Date() })
    .where(eq(importBatch.id, batch.id));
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
