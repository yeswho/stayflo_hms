import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { parseBatch } from './service/batches';

/** `import.parse`: stages an uploaded file's rows (FR-15.1, Unit 6.1). */
export const parseImport: JobHandler<TopicPayload<'import.parse'>> = ({ tx, orgId, payload }) =>
  parseBatch(tx, orgId!, payload.batchId);
