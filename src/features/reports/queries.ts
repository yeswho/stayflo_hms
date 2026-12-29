import type { ExportName, ReportQueryData, ReportTable } from './model';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq } from 'drizzle-orm';
import { orgMember } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { storageConfigured } from '@/server/storage';
import { reportExport } from './schema';
import { runReport } from './service/reports';
import 'server-only';

// Reports page reads (Unit 4.11).

type ExportView = {
  id: string;
  report: ExportName;
  from: string;
  to: string;
  format: 'csv' | 'xlsx';
  status: 'pending' | 'succeeded' | 'failed';
  rowCount: number | null;
  /** Display name, or null for night audit's exports. */
  requestedBy: string | null;
  createdAt: string;
};

export type ReportsView = { table: ReportTable; exports: ExportView[]; canExport: boolean };

export async function getReports(ctx: TenantContext, query: ReportQueryData): Promise<ReportsView> {
  const canExport = await storageConfigured(); // outside the transaction: it may read the storage targets
  return withTenant(ctx, async (tx) => {
    const table = await runReport(tx, ctx, query, { page: true });
    const rows = await tx
      .select({
        id: reportExport.id,
        report: reportExport.report,
        from: reportExport.fromDate,
        to: reportExport.toDate,
        format: reportExport.format,
        status: reportExport.status,
        rowCount: reportExport.rowCount,
        requestedBy: reportExport.requestedBy,
        name: orgMember.displayName,
        createdAt: reportExport.createdAt,
      })
      .from(reportExport)
      .leftJoin(orgMember, and(eq(orgMember.orgId, reportExport.orgId), eq(orgMember.userId, reportExport.requestedBy)))
      .where(and(eq(reportExport.orgId, ctx.orgId), eq(reportExport.propertyId, ctx.propertyId)))
      .orderBy(desc(reportExport.createdAt))
      .limit(12);
    return {
      table,
      canExport,
      exports: rows.map(({ name, ...row }) => ({
        ...row,
        requestedBy: row.requestedBy === 'system' ? null : (name ?? row.requestedBy),
        createdAt: row.createdAt.toISOString(),
      })),
    };
  });
}
