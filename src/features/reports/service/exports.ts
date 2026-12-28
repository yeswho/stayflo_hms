import type { DownloadExportData, ExportReportData, ReportName, ReportTable, ReportValue } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { SheetCell } from '@/server/spreadsheet';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { property } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toCsv, toXlsx } from '@/server/spreadsheet';
import { keyPrefix, objectRef, presignDownload, putObject, storageConfigured } from '@/server/storage';
import { marketOf } from '@/utils/markets';
import { toDecimalString } from '@/utils/money';
import { REPORT_SPEC } from '../model';
import { reportExport } from '../schema';
import { runReport } from './reports';
import 'server-only';

// Report exports (FR-14.5, Unit 4.11): requested here, made by the `report.export` job (the report run in the
// worker, written as CSV or XLSX and stored in S3), then downloaded with a short-lived link.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const CONTENT_TYPE = { csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as const;

/** Night audit's exports of the day it closed (step 6). */
const AUDIT_REPORTS: readonly ReportName[] = ['revenue', 'occupancy', 'payments', 'tax'];

async function requireStorage() {
  if (!(await storageConfigured())) {
    throw new DomainError('CONFLICT', 'File storage isn\'t set up, so reports can\'t be exported yet.', { fieldErrors: { format: ['storage'] } });
  }
}

/** Queues an export of a report over a range. */
export async function requestExport(ctx: TenantContext, tx: DbExecutor, input: ExportReportData, audit: Audit) {
  const market = REPORT_SPEC[input.report].market;
  if (market && market !== marketOf(ctx.country)) {
    throw new DomainError('VALIDATION_ERROR', 'This report isn\'t available for this property\'s country.', { fieldErrors: { report: ['market'] } });
  }
  await requireStorage();
  const [row] = await tx
    .insert(reportExport)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, report: input.report, fromDate: input.from, toDate: input.to, format: input.format, locale: input.locale, requestedBy: ctx.userId })
    .returning({ id: reportExport.id });
  await emit(tx, 'report.export', { propertyId: ctx.propertyId, exportId: row!.id });
  await audit({ action: 'report.export', entityType: 'report_export', entityId: row!.id, after: { report: input.report, from: input.from, to: input.to, format: input.format } });
  return { exportId: row!.id };
}

/** Night audit step 6: the closed day's standard reports, as XLSX. Nothing without storage. */
export async function queueAuditExports(tx: DbExecutor, scope: Scope, date: string, runId: string, requestedBy: string) {
  if (!(await storageConfigured())) {
    return { exports: 0, reason: 'storage_not_configured' };
  }
  const rows = await tx
    .insert(reportExport)
    .values(AUDIT_REPORTS.map(report => ({ ...scope, report, fromDate: date, toDate: date, format: 'xlsx' as const, requestedBy, nightAuditRunId: runId })))
    .returning({ id: reportExport.id });
  for (const row of rows) {
    await emit(tx, 'report.export', { propertyId: scope.propertyId, exportId: row.id });
  }
  return { exports: rows.length };
}

type Messages = typeof en.Reports;
const MESSAGES: Record<'en' | 'ne', Messages> = { en: en.Reports, ne: ne.Reports as Messages };

/** `6667` basis points → `0.6667`, exactly. */
const bpsFraction = (bps: number) => `${bps < 0 ? '-' : ''}${Math.trunc(Math.abs(bps) / 10000)}.${String(Math.abs(bps) % 10000).padStart(4, '0')}`;

/** The report as sheet rows: translated headings, then the rows, then a totals row when there is one. */
function sheetRows(table: ReportTable, currency: string, locale: 'en' | 'ne'): SheetCell[][] {
  const m = MESSAGES[locale] as Record<string, string>;
  const label = (key: string) => m[key] ?? key;
  const cell = (kind: ReportTable['columns'][number]['kind'], value: ReportValue): SheetCell => {
    if (value === null || value === undefined) {
      return null;
    }
    switch (kind) {
      case 'money':
        return { kind: 'number', value: toDecimalString(BigInt(value), currency), format: 'money' };
      case 'count':
        return { kind: 'number', value: String(value), format: 'integer' };
      case 'bps':
        return { kind: 'number', value: bpsFraction(typeof value === 'number' ? value : 0), format: 'percent' };
      case 'enum':
        return { kind: 'text', value: label(`value_${value}`) };
      default:
        return { kind: 'text', value: String(value) };
    }
  };
  const header = table.columns.map(c => ({ kind: 'text' as const, value: label(`col_${c.key}`) }));
  const body = table.rows.map(row => table.columns.map(c => cell(c.kind, row[c.key] ?? null)));
  if (!table.totals) {
    return [header, ...body];
  }
  const totals = table.columns.map((c, i) => (i === 0 ? { kind: 'text' as const, value: label('total') } : cell(c.kind, table.totals![c.key] ?? null)));
  return [header, ...body, totals];
}

/** `report.export` job: runs the report and stores the file. A failure is recorded on the row, not retried. */
export async function renderExport(tx: DbExecutor, scope: Scope, exportId: string) {
  const [row] = await tx
    .select()
    .from(reportExport)
    .where(and(eq(reportExport.orgId, scope.orgId), eq(reportExport.propertyId, scope.propertyId), eq(reportExport.id, exportId)))
    .for('update');
  if (!row || row.status !== 'pending') {
    return { exportId, skipped: row?.status ?? 'missing' };
  }
  const fail = async (error: string) => {
    await tx.update(reportExport).set({ status: 'failed', error, finishedAt: new Date() }).where(eq(reportExport.id, exportId));
    return { exportId, failed: error };
  };
  // The active storage target now; the stored reference keeps naming it after the active one changes
  const ref = await objectRef(`${keyPrefix(scope, 'report_export')}${row.id}.${row.format}`);
  if (!ref) {
    return fail('storage_not_configured');
  }
  const [prop] = await tx.select({ currency: property.currency }).from(property).where(eq(property.id, scope.propertyId));
  const table = await runReport(tx, scope, { report: row.report, from: row.fromDate, to: row.toDate });
  const locale = row.locale === 'ne' ? 'ne' : 'en';
  const rows = sheetRows(table, prop!.currency, locale);
  const file = row.format === 'csv' ? toCsv(rows) : toXlsx(MESSAGES[locale][`report_${row.report}`], rows);
  try {
    await putObject(scope, 'report_export', ref, file, CONTENT_TYPE[row.format]);
  } catch (error) {
    return fail(error instanceof Error ? error.message.slice(0, 500) : String(error));
  }
  await tx
    .update(reportExport)
    .set({ status: 'succeeded', fileKey: ref, rowCount: table.rows.length, bytes: file.byteLength, finishedAt: new Date() })
    .where(eq(reportExport.id, exportId));
  return { exportId, rows: table.rows.length, bytes: file.byteLength };
}

/** A one-minute link to a finished export, saved as e.g. `revenue_2026-12-01_2026-12-07.xlsx`. */
export async function exportDownload(ctx: TenantContext, tx: DbExecutor, input: DownloadExportData, audit: Audit) {
  const [row] = await tx
    .select()
    .from(reportExport)
    .where(and(eq(reportExport.orgId, ctx.orgId), eq(reportExport.propertyId, ctx.propertyId), eq(reportExport.id, input.exportId)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'There is no such export at this property.');
  }
  if (row.status !== 'succeeded' || !row.fileKey) {
    throw new DomainError('CONFLICT', 'This export isn\'t ready.', { fieldErrors: { exportId: [row.status] } });
  }
  await requireStorage();
  const range = row.fromDate === row.toDate ? row.toDate : `${row.fromDate}_${row.toDate}`;
  const url = await presignDownload(ctx, 'report_export', row.fileKey, `${ctx.propertySlug}_${row.report}_${range}.${row.format}`);
  await audit({ action: 'report.download', entityType: 'report_export', entityId: row.id, after: { report: row.report, from: row.fromDate, to: row.toDate } });
  return { url };
}
