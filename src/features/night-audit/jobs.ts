import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { executeStep } from './service/run';
import { queueDueAudits, startScheduledAudit } from './service/scheduled';

/** `night_audit.step`: one step of a run, recorded; the next step is queued when it succeeds (Unit 4.10). */
export const runAuditStep: JobHandler<TopicPayload<'night_audit.step'>> = ({ tx, orgId, payload }) =>
  executeStep(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.runId, payload.step);

/** `night_audit.tick` (platform, every minute): queues the scheduled audits due now (Unit 4.11). */
export const tickAudits: JobHandler<TopicPayload<'night_audit.tick'>> = ({ tx }) => queueDueAudits(tx, new Date());

/** `night_audit.scheduled`: acknowledges what's open and starts the audit (FR-14.3). */
export const runScheduledAudit: JobHandler<TopicPayload<'night_audit.scheduled'>> = ({ tx, orgId, payload }) =>
  startScheduledAudit(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.businessDate);
