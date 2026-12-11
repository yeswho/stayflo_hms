import * as z from 'zod';
import { MappingSchema } from './fields';

// Data migration batches (FR-15.1, Unit 6.1): what can be imported, from which files, and the inputs of the
// upload and batch actions. Shared by the imports page, the actions and the service.

const IMPORT_ENTITIES = ['rooms', 'guests', 'reservations', 'menu_items'] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

/** Guests are shared by every property in the group; everything else is imported into one property. */
export const isGroupEntity = (entity: ImportEntity) => entity === 'guests';

/** FR-15.1: files up to 20 MB. */
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

export const CSV_TYPE = 'text/csv';
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The type a file is uploaded as, from its extension: browsers report CSV as `text/csv`,
 * `application/vnd.ms-excel` or nothing at all depending on the system, so the name decides.
 * Tab-separated text (`.tsv`, `.txt`) is read as CSV, with its delimiter detected.
 */
export function importContentType(fileName: string): typeof CSV_TYPE | typeof XLSX_TYPE | null {
  const extension = fileName.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extension === 'csv' || extension === 'tsv' || extension === 'txt') {
    return CSV_TYPE;
  }
  return extension === 'xlsx' ? XLSX_TYPE : null;
}

/** Batches still in the engine's hands: they hold their (property, entity) slot. */
export const ACTIVE_STATUSES = ['uploaded', 'parsing', 'parsed', 'validating', 'validated', 'committing', 'rolling_back'] as const;
/** Batches the user may still drop: nothing has been written to the hotel's data yet. */
export const DISCARDABLE_STATUSES = ['uploaded', 'parsing', 'parsed', 'validating', 'validated'] as const;

const FileFields = {
  entity: z.enum(IMPORT_ENTITIES),
  /** Null for guests. */
  propertyId: z.uuid().nullable(),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.enum([CSV_TYPE, XLSX_TYPE]),
  bytes: z.number().int().min(1).max(MAX_IMPORT_BYTES),
};

const scoped = <T extends { entity: ImportEntity; propertyId: string | null }>(value: T) =>
  isGroupEntity(value.entity) === (value.propertyId === null);

/** Asks where to upload a file (a presigned PUT). */
export const ImportUploadInput = z.object(FileFields).refine(scoped, { path: ['propertyId'], message: 'scope' });

/** Opens a batch for an uploaded file, which the worker then reads. */
export const CreateImportInput = z.object({ ...FileFields, fileKey: z.string().min(1).max(300) }).refine(scoped, { path: ['propertyId'], message: 'scope' });
export type CreateImportData = z.output<typeof CreateImportInput>;

export const DiscardImportInput = z.object({ batchId: z.uuid() });
export type DiscardImportData = z.output<typeof DiscardImportInput>;

/** Batches whose columns may be (re)mapped: read, and not yet importing. Re-mapping a checked batch unchecks it. */
export const MAPPABLE_STATUSES = ['parsed', 'validated'] as const;
/** Batches whose rows have verdicts to report: checked, imported (with what failed) or rolled back. */
export const REPORT_STATUSES = ['validated', 'committed', 'rolled_back'] as const;

/** Saves which column feeds which field (Unit 6.2), with the template it came from, if any. */
export const SaveMappingInput = z.object({ batchId: z.uuid(), mapping: MappingSchema, templateId: z.uuid().nullable() });
export type SaveMappingData = z.output<typeof SaveMappingInput>;

/** Saves a mapping as a named template for the group, replacing one of the same name. */
export const SaveTemplateInput = z.object({ entity: z.enum(IMPORT_ENTITIES), name: z.string().trim().min(1).max(80), mapping: MappingSchema });
export type SaveTemplateData = z.output<typeof SaveTemplateInput>;

/** Checks every row of a mapped batch against the file and the hotel's data (Unit 6.3). */
export const ValidateImportInput = z.object({ batchId: z.uuid() });
export type ValidateImportData = z.output<typeof ValidateImportInput>;

/** Commit a checked batch, or roll a committed one back (Unit 6.4). */
export const BatchActionInput = z.object({ batchId: z.uuid() });
