import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { parseBatch } from './service/batches';
import { validateBatch } from './service/validate';

/** `import.parse`: stages an uploaded file's rows (FR-15.1, Unit 6.1). */
export const parseImport: JobHandler<TopicPayload<'import.parse'>> = ({ tx, orgId, payload }) =>
  parseBatch(tx, orgId!, payload.batchId);

/** `import.validate`: checks every staged row of a mapped batch (FR-15.3, Unit 6.3). */
export const validateImport: JobHandler<TopicPayload<'import.validate'>> = ({ tx, orgId, payload }) =>
  validateBatch(tx, orgId!, payload.batchId);
