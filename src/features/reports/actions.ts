'use server';

import { action } from '@/server/action';
import { DownloadExportInput, ExportReportInput } from './model';
import { exportDownload, requestExport } from './service/exports';

// Report exports (/dashboard/[propertySlug]/reports, Unit 4.11): reports.read (PRD §3).

export const exportReport = action(
  { name: 'report.export', scope: 'property', permission: 'reports.read', idempotent: true, input: ExportReportInput },
  ({ ctx, tx, input, audit }) => requestExport(ctx, tx, input, audit),
);

export const downloadExport = action(
  { name: 'report.download', scope: 'property', permission: 'reports.read', input: DownloadExportInput },
  ({ ctx, tx, input, audit }) => exportDownload(ctx, tx, input, audit),
);
