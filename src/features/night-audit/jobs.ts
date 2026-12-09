import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { executeStep } from './service/run';

/** `night_audit.step`: one step of a run, recorded; the next step is queued when it succeeds (Unit 4.10). */
export const runAuditStep: JobHandler<TopicPayload<'night_audit.step'>> = ({ tx, orgId, payload }) =>
  executeStep(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.runId, payload.step);
