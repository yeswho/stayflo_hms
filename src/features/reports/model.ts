import * as z from 'zod';
import { daysBetween } from '@/utils/BusinessDate';

// Report definitions (FR-14.5, FR-12.3, Unit 4.11), shared by the page, the queries and the export job.
// A report is a table of typed columns; values cross as JSON: money as minor-unit digit strings, counts and
// basis points as numbers, dates as `YYYY-MM-DD`, and `enum` values as keys translated as `Reports.value_<key>`.

export const REPORTS = ['revenue', 'occupancy', 'movements', 'in_house', 'payments', 'tax', 'trial_balance', 'channel_production', 'channel_reconciliation'] as const;
export type ReportName = (typeof REPORTS)[number];

type ColumnKind = 'text' | 'date' | 'money' | 'count' | 'bps' | 'enum';
/** `secondary`: hidden on phones (the page drops columns rather than reflowing the table); files keep them. */
export type ReportColumn = { key: string; kind: ColumnKind; secondary?: true };
export type ReportValue = string | number | null;
export type ReportRow = Record<string, ReportValue>;
export type ReportTable = {
  report: ReportName;
  from: string;
  to: string;
  columns: ReportColumn[];
  rows: ReportRow[];
  /** Sums (and recomputed ratios) of the numeric columns; null when a total means nothing. */
  totals: ReportRow | null;
};

const col = (key: string, kind: ColumnKind): ReportColumn => ({ key, kind });
const extra = (key: string, kind: ColumnKind): ReportColumn => ({ key, kind, secondary: true });

/** Each report's columns, and whether it is as of one date (`to`) rather than over a range. */
export const REPORT_SPEC: Record<ReportName, { columns: ReportColumn[]; asOf: boolean }> = {
  revenue: { asOf: false, columns: [col('date', 'date'), col('code', 'text'), extra('name', 'text'), extra('net', 'money'), extra('tax', 'money'), col('total', 'money')] },
  occupancy: {
    asOf: false,
    columns: [col('date', 'date'), extra('rooms_available', 'count'), extra('rooms_sold', 'count'), col('occupancy', 'bps'), extra('room_revenue', 'money'), extra('adr', 'money'), col('revpar', 'money'), extra('arrivals', 'count'), extra('departures', 'count'), extra('no_shows', 'count')],
  },
  movements: { asOf: false, columns: [col('date', 'date'), col('movement', 'enum'), col('confirmation', 'text'), extra('guest', 'text'), extra('room_type', 'text'), col('room', 'text'), extra('status', 'enum')] },
  in_house: { asOf: true, columns: [col('room', 'text'), col('confirmation', 'text'), col('guest', 'text'), extra('arrival', 'date'), col('departure', 'date'), extra('guests', 'count')] },
  payments: { asOf: false, columns: [col('method', 'enum'), extra('payments', 'count'), col('received', 'money'), extra('refunds', 'count'), extra('refunded', 'money'), col('net', 'money')] },
  tax: { asOf: false, columns: [col('code', 'text'), extra('name', 'text'), col('taxable', 'money'), col('tax', 'money')] },
  trial_balance: { asOf: true, columns: [col('code', 'text'), col('account', 'text'), extra('type', 'enum'), col('debit', 'money'), col('credit', 'money')] },
  // Unit 9.5: room nights sold by source and OTA over the stay dates, and OTA bookings against StayFlo's
  channel_production: { asOf: false, columns: [col('source', 'enum'), col('channel', 'text'), col('room_nights', 'count'), col('revenue', 'money'), extra('adr', 'money'), col('commission', 'money'), extra('net', 'money')] },
  channel_reconciliation: {
    asOf: false,
    columns: [col('arrival', 'date'), col('channel', 'text'), col('ota_code', 'text'), extra('guest', 'text'), extra('ota_status', 'enum'), col('confirmation', 'text'), extra('stayflo_status', 'enum'), extra('ota_amount', 'money'), extra('stayflo_amount', 'money'), col('difference', 'money'), extra('commission', 'money'), col('flag', 'enum')],
  },
};

/** The longest range a report or export covers, in days (a year, leap day included). */
const MAX_RANGE_DAYS = 366;

const isoDate = z.iso.date();
const RANGE = { report: z.enum(REPORTS), from: isoDate, to: isoDate };
const ordered = (r: { from: string; to: string }) => r.from <= r.to;
const short = (r: { from: string; to: string }) => daysBetween(r.from, r.to) <= MAX_RANGE_DAYS;

/** What the reports page shows (search params). */
export const ReportQuery = z
  .object(RANGE)
  .refine(ordered, { path: ['to'], message: 'before_from' })
  .refine(short, { path: ['from'], message: 'too_long' });
export type ReportQueryData = z.output<typeof ReportQuery>;

/** Export a report to a file, made in the background (FR-14.5). */
export const ExportReportInput = z
  .object({ ...RANGE, format: z.enum(['csv', 'xlsx']), locale: z.enum(['en', 'ne']) })
  .refine(ordered, { path: ['to'], message: 'before_from' })
  .refine(short, { path: ['from'], message: 'too_long' });
export type ExportReportData = z.output<typeof ExportReportInput>;

export const DownloadExportInput = z.object({ exportId: z.uuid() });
export type DownloadExportData = z.output<typeof DownloadExportInput>;
