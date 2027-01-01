import type { DownloadExportData, ExportNightAuditData, ExportReportData, ReportTable, ReportValue } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { Sheet, SheetCell } from '@/server/spreadsheet';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq } from 'drizzle-orm';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { property } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toCsv, toWorkbook, toXlsx } from '@/server/spreadsheet';
import { keyPrefix, objectRef, presignDownload, putObject, storageConfigured } from '@/server/storage';
import { marketOf } from '@/utils/markets';
import { toDecimalString } from '@/utils/money';
import { fromMilli } from '@/utils/quantity';
import { REPORT_SPEC } from '../model';
import { reportExport } from '../schema';
import { nightAuditData, runReport } from './reports';
import 'server-only';

// Report exports (FR-14.5, Unit 4.11): requested here, made by the `report.export` job (the report run in the
// worker, written as CSV or XLSX and stored in S3), then downloaded with a short-lived link.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const CONTENT_TYPE = { csv: 'text/csv', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as const;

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

/** Night audit step 6: the closed day's night audit report, one XLSX workbook. Nothing without storage. */
export async function queueAuditExports(tx: DbExecutor, scope: Scope, date: string, runId: string, requestedBy: string) {
  if (!(await storageConfigured())) {
    return { exports: 0, reason: 'storage_not_configured' };
  }
  const [row] = await tx
    .insert(reportExport)
    .values({ ...scope, report: 'night_audit', fromDate: date, toDate: date, format: 'xlsx', requestedBy, nightAuditRunId: runId })
    .returning({ id: reportExport.id });
  await emit(tx, 'report.export', { propertyId: scope.propertyId, exportId: row!.id });
  return { exports: 1, exportId: row!.id };
}

/** A closed day's latest night audit report, made by the audit or again on request; null when none was queued. */
export async function nightAuditExportOf(tx: DbExecutor, scope: Scope, date: string) {
  const [row] = await tx
    .select({ id: reportExport.id, status: reportExport.status })
    .from(reportExport)
    .where(and(eq(reportExport.orgId, scope.orgId), eq(reportExport.propertyId, scope.propertyId), eq(reportExport.report, 'night_audit'), eq(reportExport.toDate, date)))
    .orderBy(desc(reportExport.createdAt))
    .limit(1);
  return row ?? null;
}

/** Makes a closed day's night audit report again: when storage was off at the audit, or the file failed. */
export async function requestNightAuditExport(ctx: TenantContext, tx: DbExecutor, input: ExportNightAuditData, audit: Audit) {
  if (input.date >= ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Only a day the night audit has closed has a night audit report.', { fieldErrors: { date: ['not_closed'] } });
  }
  await requireStorage();
  const [row] = await tx
    .insert(reportExport)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, report: 'night_audit', fromDate: input.date, toDate: input.date, format: 'xlsx', locale: input.locale, requestedBy: ctx.userId })
    .returning({ id: reportExport.id });
  await emit(tx, 'report.export', { propertyId: ctx.propertyId, exportId: row!.id });
  await audit({ action: 'report.export', entityType: 'report_export', entityId: row!.id, after: { report: 'night_audit', from: input.date, to: input.date, format: 'xlsx' } });
  return { exportId: row!.id };
}

type Messages = typeof en.Reports;
const MESSAGES: Record<'en' | 'ne', Messages> = { en: en.Reports, ne: ne.Reports as Messages };

/** `6667` basis points → `0.6667`, exactly. */
const bpsFraction = (bps: number) => `${bps < 0 ? '-' : ''}${Math.trunc(Math.abs(bps) / 10000)}.${String(Math.abs(bps) % 10000).padStart(4, '0')}`;

type Kind = ReportTable['columns'][number]['kind'];

/** A report value as a cell: money from minor units, basis points as a fraction, enums translated. */
function cellOf(kind: Kind, value: ReportValue, currency: string, locale: 'en' | 'ne'): SheetCell {
  const m = MESSAGES[locale] as Record<string, string>;
  if (value === null || value === undefined) {
    return null;
  }
  switch (kind) {
    case 'money':
      return { kind: 'number', value: toDecimalString(BigInt(value), currency), format: 'money' };
    case 'count':
      return { kind: 'number', value: String(value), format: 'integer' };
    case 'quantity':
      return { kind: 'number', value: fromMilli(BigInt(value)), format: 'quantity' };
    case 'bps':
      return { kind: 'number', value: bpsFraction(typeof value === 'number' ? value : 0), format: 'percent' };
    case 'enum':
      return { kind: 'text', value: m[`value_${value}`] ?? String(value) };
    default:
      return { kind: 'text', value: String(value) };
  }
}

/** A table as sheet rows (`boldHeader` where the sheet's first row isn't its heading): translated headings, then the rows, then a totals row when there is one. */
function sheetRows(table: Pick<ReportTable, 'columns' | 'rows' | 'totals'>, currency: string, locale: 'en' | 'ne', boldHeader = false): SheetCell[][] {
  const m = MESSAGES[locale] as Record<string, string>;
  const label = (key: string) => m[key] ?? key;
  const cell = (kind: Kind, value: ReportValue) => cellOf(kind, value, currency, locale);
  const header = table.columns.map(c => ({ kind: 'text' as const, value: label(`col_${c.key}`), ...(boldHeader && { bold: true }) }));
  const body = table.rows.map(row => table.columns.map(c => cell(c.kind, row[c.key] ?? null)));
  if (!table.totals) {
    return [header, ...body];
  }
  const totals = table.columns.map((c, i) => (i === 0 ? { kind: 'text' as const, value: label('total') } : cell(c.kind, table.totals![c.key] ?? null)));
  return [header, ...body, totals];
}

/**
 * Night audit's report of a closed day, as workbook sheets. The first sheet is the one to read: the day's
 * figures, then every room in house (guest, who booked it, plan, the night's rate, days to check-out and what
 * they owe), then revenue by charge code. The day's payments by method and taxes follow on their own sheets.
 */
async function nightAuditSheets(tx: DbExecutor, scope: Scope, date: string, currency: string, locale: 'en' | 'ne'): Promise<{ sheets: Sheet[]; rows: number }> {
  const m = MESSAGES[locale];
  const data = await nightAuditData(tx, scope, date);
  const [prop] = await tx.select({ name: property.name }).from(property).where(eq(property.id, scope.propertyId));
  const text = (value: string, bold = false): SheetCell => ({ kind: 'text', value, ...(bold && { bold }) });
  const figure = (label: string, kind: Kind, value: ReportValue): SheetCell[] => [text(label), cellOf(kind, value, currency, locale)];
  const stat = data.statistics;
  const summary: SheetCell[][] = stat
    ? [
        figure(m.col_rooms_available, 'count', stat.roomsAvailable),
        figure(m.col_rooms_sold, 'count', stat.roomsSold),
        figure(m.col_occupancy, 'bps', stat.occupancyBps),
        figure(m.col_adr, 'money', stat.adrMinor),
        figure(m.col_revpar, 'money', stat.revparMinor),
        figure(m.col_room_revenue, 'money', stat.roomRevenueMinor),
        figure(m.col_arrivals, 'count', stat.arrivals),
        figure(m.col_departures, 'count', stat.departures),
        figure(m.col_no_shows, 'count', stat.noShows),
      ]
    : [[text(m.na_not_closed)]];
  const totals = data.inHouse.totals;
  const sections = (title: string, rows: SheetCell[][]) => [[text(title, true)], ...rows, []];
  // Money out (Unit 15.3): expenses, vendor payments, the cash count, and the day's estimated profit
  const moneyOutRows = (out: typeof data.moneyOut): SheetCell[][] => {
    const cash = out.cash;
    return [
      ...sections(m.na_money_out, [
        figure(m.na_expenses, 'money', out.expensesMinor),
        figure(m.na_bills, 'money', out.billsMinor),
        figure(m.na_vendor_paid, 'money', out.vendorPaidMinor),
      ]),
      ...sections(m.na_expenses_by_category, out.expenses.rows.length === 0 ? [[text(m.na_expenses_none)]] : sheetRows(out.expenses, currency, locale, true)),
      ...sections(m.na_vendor_payments, out.vendorPayments.rows.length === 0 ? [[text(m.na_vendor_payments_none)]] : sheetRows(out.vendorPayments, currency, locale, true)),
      ...sections(m.na_cash, !cash
        ? [[text(m.na_cash_not_counted)]]
        : cash.opening
          ? [[text(m.na_cash_opening)], figure(m.na_cash_counted, 'money', cash.countedMinor)]
          : [
              figure(m.na_cash_opening_amount, 'money', cash.openingMinor),
              figure(m.na_cash_in, 'money', cash.inMinor),
              figure(m.na_cash_out, 'money', cash.outMinor),
              figure(m.na_cash_banked, 'money', cash.bankedMinor),
              figure(m.na_cash_expected, 'money', cash.expectedMinor),
              figure(m.na_cash_counted, 'money', cash.countedMinor),
              figure(m.na_cash_difference, 'money', cash.differenceMinor),
              ...(cash.reason ? [[text(m.na_cash_reason), text(cash.reason)]] : []),
            ]),
      ...sections(m.na_food_cost, [
        figure(m.na_food_revenue, 'money', out.food.revenueMinor),
        figure(m.na_food_issued, 'money', out.food.issuedMinor),
        ...(out.food.bps === null ? [] : [figure(m.na_food_share, 'bps', out.food.bps)]),
        [text(m.na_food_note)],
      ]),
      ...sections(m.na_profit, [
        figure(m.na_revenue_net, 'money', out.revenueNetMinor),
        figure(m.na_expenses_net, 'money', out.expensesNetMinor),
        figure(m.na_bills_net, 'money', out.billsNetMinor),
        [text(m.na_profit_estimate, true), cellOf('money', out.profitMinor, currency, locale)],
        [text(m.na_profit_note)],
      ]),
    ];
  };
  const first: SheetCell[][] = [
    [text(prop!.name, true)],
    [text(m.report_night_audit, true), text(date)],
    [],
    ...sections(m.na_summary, [
      ...summary,
      figure(m.na_guests_in_house, 'count', totals?.guests ?? 0),
      figure(m.na_payments_net, 'money', data.payments.totals?.net ?? '0'),
      figure(m.na_balance_in_house, 'money', totals?.balance ?? '0'),
    ]),
    ...sections(m.na_in_house, data.inHouse.rows.length === 0 ? [[text(m.na_in_house_none)]] : sheetRows(data.inHouse, currency, locale, true)),
    ...sections(m.na_revenue, data.revenue.rows.length === 0 ? [[text(m.na_revenue_none)]] : sheetRows(data.revenue, currency, locale, true)),
    ...moneyOutRows(data.moneyOut),
  ];
  return {
    sheets: [
      // Several tables on one sheet: titles and headings are bold cells, and no row is frozen
      { name: m.na_sheet, rows: first, header: false },
      { name: m.report_payments, rows: sheetRows(data.payments, currency, locale) },
      { name: m.report_tax, rows: sheetRows(data.tax, currency, locale) },
    ],
    rows: data.inHouse.rows.length,
  };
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
  const locale = row.locale === 'ne' ? 'ne' : 'en';
  let file: Uint8Array;
  let rowCount: number;
  if (row.report === 'night_audit') {
    const book = await nightAuditSheets(tx, scope, row.toDate, prop!.currency, locale);
    file = toWorkbook(book.sheets);
    rowCount = book.rows;
  } else if (row.report === 'revenue') {
    // Retired: an export queued before it was can't be made any more
    return fail('report_retired');
  } else {
    const table = await runReport(tx, scope, { report: row.report, from: row.fromDate, to: row.toDate });
    const rows = sheetRows(table, prop!.currency, locale);
    file = row.format === 'csv' ? toCsv(rows) : toXlsx(MESSAGES[locale][`report_${row.report}`], rows);
    rowCount = table.rows.length;
  }
  try {
    await putObject(scope, 'report_export', ref, file, CONTENT_TYPE[row.format]);
  } catch (error) {
    return fail(error instanceof Error ? error.message.slice(0, 500) : String(error));
  }
  await tx
    .update(reportExport)
    .set({ status: 'succeeded', fileKey: ref, rowCount, bytes: file.byteLength, finishedAt: new Date() })
    .where(eq(reportExport.id, exportId));
  return { exportId, rows: rowCount, bytes: file.byteLength };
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
