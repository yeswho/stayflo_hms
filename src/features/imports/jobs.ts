import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { parseBatch } from './service/batches';
import { commitChunk, rollbackBatch } from './service/commit';
import { validateBatch } from './service/validate';

/** `import.parse`: stages an uploaded file's rows (FR-15.1, Unit 6.1). */
export const parseImport: JobHandler<TopicPayload<'import.parse'>> = ({ tx, orgId, payload }) =>
  parseBatch(tx, orgId!, payload.batchId);

/** `import.validate`: checks every staged row of a mapped batch (FR-15.3, Unit 6.3). */
export const validateImport: JobHandler<TopicPayload<'import.validate'>> = ({ tx, orgId, payload }) =>
  validateBatch(tx, orgId!, payload.batchId);

/** `import.commit`: commits one chunk of a batch's valid rows (FR-15.4, Unit 6.4). */
export const commitImport: JobHandler<TopicPayload<'import.commit'>> = ({ tx, orgId, payload }) =>
  commitChunk(tx, orgId!, payload.batchId, payload.chunk);

/** `import.rollback`: removes what a batch created, unless something uses it since (FR-15.5, Unit 6.4). */
export const rollbackImport: JobHandler<TopicPayload<'import.rollback'>> = ({ tx, orgId, payload }) =>
  rollbackBatch(tx, orgId!, payload.batchId);
