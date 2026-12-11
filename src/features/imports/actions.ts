'use server';

import { getTranslations } from 'next-intl/server';
import * as z from 'zod';
import { action } from '@/server/action';
import { newObjectKey, presignUpload, storageConfigured } from '@/server/storage';
import { requireOrgContext } from '@/server/tenant';
import { CreateImportInput, DiscardImportInput, ImportUploadInput, SaveMappingInput, SaveTemplateInput, ValidateImportInput } from './model';
import { importProblemRows } from './queries';
import { discardImport as dropBatch, mayImport, createImport as openBatch } from './service/batches';
import { saveMapping, saveTemplate, startValidation } from './service/mapping';
import { problemsCsv, problemsFileName } from './service/problems';

// Data migration (/dashboard/imports, Unit 6.1): import.manage (PRD §3), checked again per property.

/**
 * Where the browser uploads one import file: a fresh key under the scope's prefix and a five-minute PUT URL
 * signed for that type and exact size. Nothing is written until `import.create` names the key, so not an
 * `action()`. Null without permission for the scope, without storage, or for a type or size not allowed.
 */
export async function requestImportUpload(input: unknown): Promise<{ key: string; url: string } | null> {
  const parsed = ImportUploadInput.safeParse(input);
  if (!parsed.success || !storageConfigured()) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireOrgContext();
  } catch {
    return null;
  }
  const scope = { orgId: ctx.orgId, propertyId: parsed.data.propertyId };
  const key = mayImport(ctx, scope.propertyId) ? newObjectKey(scope, 'import_file', parsed.data.contentType) : null;
  return key ? { key, url: await presignUpload(scope, 'import_file', key, parsed.data.contentType, parsed.data.bytes) } : null;
}

export const createImport = action(
  { name: 'import.create', scope: 'org', permission: 'import.manage', idempotent: true, input: CreateImportInput },
  ({ ctx, tx, input, audit }) => openBatch(ctx, tx, input, audit),
);

export const discardImport = action(
  { name: 'import.discard', scope: 'org', permission: 'import.manage', input: DiscardImportInput },
  ({ ctx, tx, input, audit }) => dropBatch(ctx, tx, input, audit),
);

export const saveImportMapping = action(
  { name: 'import.map', scope: 'org', permission: 'import.manage', input: SaveMappingInput },
  ({ ctx, tx, input, audit }) => saveMapping(ctx, tx, input, audit),
);

export const saveImportTemplate = action(
  { name: 'import.template.save', scope: 'org', permission: 'import.manage', input: SaveTemplateInput },
  ({ ctx, tx, input, audit }) => saveTemplate(ctx, tx, input, audit),
);

export const validateImport = action(
  { name: 'import.validate', scope: 'org', permission: 'import.manage', input: ValidateImportInput },
  ({ ctx, tx, input, audit }) => startValidation(ctx, tx, input, audit),
);

/**
 * The problems file of a checked batch (Unit 6.3), in the user's language: its rows that won't be imported
 * or carry a warning, with the reasons. Read-only, so not an `action()`; null when not this user's to see.
 */
export async function importProblemsFile(batchId: unknown): Promise<{ fileName: string; csv: string } | null> {
  const id = z.uuid().safeParse(batchId);
  if (!id.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireOrgContext();
  } catch {
    return null;
  }
  const data = await importProblemRows(ctx, id.data);
  if (!data) {
    return null;
  }
  const t = await getTranslations('ImportFields');
  const ti = await getTranslations('Imports');
  // Keys built from stored codes, each also used literally by the page's words (fieldWords.ts)
  const word = (key: string) => (t.has(key as never) ? t(key as never) : key);
  const csv = problemsCsv(data.columns, data.rows, {
    row: ti('col_row'),
    problems: ti('csv_problems'),
    warning: ti('csv_warning'),
    label: word,
    problem: code => (t.has(`error_${code}` as never) ? word(`error_${code}`) : word(`warning_${code}`)),
  });
  return { fileName: problemsFileName(data.fileName), csv };
}
