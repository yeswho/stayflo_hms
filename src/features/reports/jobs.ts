import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { renderExport } from './service/exports';

/** `report.export`: runs the report and stores the file (FR-14.5, Unit 4.11). */
export const renderReportExport: JobHandler<TopicPayload<'report.export'>> = ({ tx, orgId, payload }) =>
  renderExport(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.exportId);
