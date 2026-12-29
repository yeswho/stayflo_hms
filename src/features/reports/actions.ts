'use server';

import { action } from '@/server/action';
import { DownloadExportInput, ExportNightAuditInput, ExportReportInput } from './model';
import { exportDownload, requestExport, requestNightAuditExport } from './service/exports';

// Report exports (/dashboard/[propertySlug]/reports, Unit 4.11): reports.read (PRD §3).

export const exportReport = action(
  { name: 'report.export', scope: 'property', permission: 'reports.read', idempotent: true, input: ExportReportInput },
  ({ ctx, tx, input, audit }) => requestExport(ctx, tx, input, audit),
);

/** Make a closed day's night audit report again, from the night audit page. */
export const exportNightAudit = action(
  { name: 'report.export_night_audit', scope: 'property', permission: 'reports.read', idempotent: true, input: ExportNightAuditInput },
  ({ ctx, tx, input, audit }) => requestNightAuditExport(ctx, tx, input, audit),
);

export const downloadExport = action(
  { name: 'report.download', scope: 'property', permission: 'reports.read', input: DownloadExportInput },
  ({ ctx, tx, input, audit }) => exportDownload(ctx, tx, input, audit),
);
