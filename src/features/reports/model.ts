import type { Market } from '@/utils/markets';
import * as z from 'zod';
import { daysBetween } from '@/utils/BusinessDate';
import { marketOf } from '@/utils/markets';

// Report definitions (FR-14.5, FR-12.3, Unit 4.11), shared by the page, the queries and the export job.
// A report is a table of typed columns; values cross as JSON: money as minor-unit digit strings, counts and
// basis points as numbers, dates as `YYYY-MM-DD`, and `enum` values as keys translated as `Reports.value_<key>`.

export const REPORTS = ['in_house', 'occupancy', 'movements', 'payments', 'tax', 'trial_balance', 'channel_production', 'channel_reconciliation', 'sales_register', 'materialized_view', 'audit_trail', 'cbms_unsynced', 'ar_aging', 'ap_aging', 'purchases', 'expenses', 'events', 'stock_on_hand', 'stock_movements', 'consumption', 'food_cost'] as const;
export type ReportName = (typeof REPORTS)[number];

/**
 * Every name an export can carry: the reports, night audit's workbook (one file per closed day: the summary,
 * revenue by charge code and the guests in house, then payments and tax), and `revenue`, the daily revenue
 * report retired in its favour, whose old exports stay downloadable.
 */
export type ExportName = ReportName | 'night_audit' | 'revenue';

type ColumnKind = 'text' | 'date' | 'money' | 'count' | 'bps' | 'enum' | 'quantity';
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
  /** The page shows at most PAGE_ROWS rows; the export has them all. */
  truncated: boolean;
};

/** The most rows the reports page shows; exports have no limit. */
export const PAGE_ROWS = 500;

const col = (key: string, kind: ColumnKind): ReportColumn => ({ key, kind });
const extra = (key: string, kind: ColumnKind): ReportColumn => ({ key, kind, secondary: true });

/** Each report's columns, and whether it is as of one date (`to`) rather than over a range. */
export const REPORT_SPEC: Record<ReportName, { columns: ReportColumn[]; asOf: boolean; market?: Market }> = {
  occupancy: {
    asOf: false,
    columns: [col('date', 'date'), extra('rooms_available', 'count'), extra('rooms_sold', 'count'), col('occupancy', 'bps'), extra('room_revenue', 'money'), extra('adr', 'money'), col('revpar', 'money'), extra('arrivals', 'count'), extra('departures', 'count'), extra('no_shows', 'count')],
  },
  movements: { asOf: false, columns: [col('date', 'date'), col('movement', 'enum'), col('confirmation', 'text'), extra('guest', 'text'), extra('room_type', 'text'), col('room', 'text'), extra('status', 'enum')] },
  // Who slept where on the night of the date, booked by whom, on which plan, at what rate (the night's own
  // price), how long they stay on and what they owe at the end of that day
  in_house: {
    asOf: true,
    columns: [
      col('room', 'text'),
      col('guest', 'text'),
      extra('booked_by', 'text'),
      extra('source', 'enum'),
      extra('plan', 'text'),
      col('rate', 'money'),
      extra('arrival', 'date'),
      extra('departure', 'date'),
      col('days_left', 'count'),
      col('balance', 'money'),
      extra('confirmation', 'text'),
      extra('guests', 'count'),
    ],
  },
  payments: { asOf: false, columns: [col('method', 'enum'), extra('payments', 'count'), col('received', 'money'), extra('refunds', 'count'), extra('refunded', 'money'), col('net', 'money')] },
  tax: { asOf: false, columns: [col('code', 'text'), extra('name', 'text'), col('taxable', 'money'), col('tax', 'money')] },
  trial_balance: { asOf: true, columns: [col('code', 'text'), col('account', 'text'), extra('type', 'enum'), col('debit', 'money'), col('credit', 'money')] },
  // Unit 9.5: room nights sold by source and OTA over the stay dates, and OTA bookings against StayFlo's
  channel_production: { asOf: false, columns: [col('source', 'enum'), col('channel', 'text'), col('room_nights', 'count'), col('revenue', 'money'), extra('adr', 'money'), col('commission', 'money'), extra('net', 'money')] },
  channel_reconciliation: {
    asOf: false,
    columns: [col('arrival', 'date'), col('channel', 'text'), col('ota_code', 'text'), extra('guest', 'text'), extra('ota_status', 'enum'), col('confirmation', 'text'), extra('stayflo_status', 'enum'), extra('ota_amount', 'money'), extra('stayflo_amount', 'money'), col('difference', 'money'), extra('commission', 'money'), col('flag', 'enum')],
  },
  // Unit 11.1, Nepal only: IRD's certification pack (the sales book, the materialized view and the audit
  // trail) and the documents not yet in CBMS. Credit notes count negative.
  sales_register: {
    asOf: false,
    market: 'NP',
    columns: [col('date', 'date'), extra('date_bs', 'text'), col('number', 'text'), extra('document', 'enum'), col('buyer', 'text'), extra('buyer_pan', 'text'), col('total_sales', 'money'), extra('exempt_sales', 'money'), extra('export_sales', 'money'), col('taxable', 'money'), col('vat', 'money')],
  },
  materialized_view: {
    asOf: false,
    market: 'NP',
    columns: [
      extra('fiscal_year', 'text'),
      col('bill_no', 'text'),
      col('customer_name', 'text'),
      extra('customer_pan', 'text'),
      col('bill_date', 'text'),
      extra('amount', 'money'),
      extra('discount', 'money'),
      extra('taxable_amount', 'money'),
      extra('tax_amount', 'money'),
      col('total_amount', 'money'),
      col('sync_with_ird', 'enum'),
      extra('is_bill_printed', 'enum'),
      extra('is_bill_active', 'enum'),
      extra('printed_time', 'text'),
      extra('entered_by', 'text'),
      extra('printed_by', 'text'),
      extra('is_realtime', 'enum'),
      extra('payment_method', 'text'),
      extra('vat_refund_amount', 'money'),
      extra('transaction_id', 'text'),
    ],
  },
  audit_trail: {
    asOf: false,
    market: 'NP',
    columns: [col('time', 'text'), col('user', 'text'), extra('actor', 'enum'), col('action', 'text'), extra('entity', 'text'), extra('entity_id', 'text'), col('outcome', 'enum')],
  },
  cbms_unsynced: {
    asOf: false,
    market: 'NP',
    columns: [col('date', 'date'), col('number', 'text'), extra('buyer', 'text'), extra('total', 'money'), col('status', 'enum'), col('reason', 'enum'), extra('attempts', 'count'), extra('last_code', 'text'), extra('last_attempt', 'text')],
  },
  // Unit 11.3: what each company account owed on the date, by how old its open items were
  ar_aging: {
    asOf: true,
    columns: [col('account', 'text'), extra('kind', 'enum'), extra('days_0_30', 'money'), extra('days_31_60', 'money'), extra('days_61_90', 'money'), extra('days_90_plus', 'money'), col('total', 'money'), extra('credit_limit', 'money')],
  },
  // Unit 15.1: what the hotel owed each vendor on the date, by how old its open bills were
  ap_aging: {
    asOf: true,
    columns: [col('vendor', 'text'), extra('tax_id', 'text'), extra('days_0_30', 'money'), extra('days_31_60', 'money'), extra('days_61_90', 'money'), extra('days_90_plus', 'money'), col('total', 'money'), extra('overdue', 'money')],
  },
  // Unit 15.1: bills dated in the range by vendor and account, less credit notes, before VAT and with it
  purchases: {
    asOf: false,
    columns: [col('vendor', 'text'), extra('code', 'text'), col('account', 'text'), extra('bills', 'count'), col('net', 'money'), extra('vat', 'money'), col('total', 'money')],
  },
  // Unit 15.2: journaled quick expenses by category, on the day each was journaled, less reversals
  expenses: {
    asOf: false,
    columns: [col('category', 'text'), extra('code', 'text'), extra('expenses', 'count'), col('net', 'money'), extra('vat', 'money'), col('total', 'money')],
  },
  // Unit 15.4: what each store held of each item at the end of the date, at average cost
  stock_on_hand: {
    asOf: true,
    columns: [col('store', 'text'), col('item', 'text'), extra('unit', 'enum'), col('quantity', 'quantity'), extra('average_cost', 'money'), col('value', 'money')],
  },
  // Unit 15.4: every stock movement in the range, oldest first; out is negative
  stock_movements: {
    asOf: false,
    columns: [col('date', 'date'), col('store', 'text'), col('item', 'text'), col('movement', 'enum'), extra('department', 'enum'), col('quantity', 'quantity'), extra('unit', 'enum'), col('value', 'money'), extra('reason', 'text')],
  },
  // Unit 15.4: stock issued in the range by department and item, at what it cost
  consumption: {
    asOf: false,
    columns: [col('department', 'enum'), col('item', 'text'), col('quantity', 'quantity'), extra('unit', 'enum'), col('value', 'money')],
  },
  // Unit 15.5: per stock item, the kitchen's expected use (today's recipes times what was sold: room-service
  // items delivered, event plates served) against what was issued to it, and the difference
  food_cost: {
    asOf: false,
    columns: [col('item', 'text'), extra('unit', 'enum'), extra('expected', 'quantity'), col('expected_value', 'money'), extra('issued', 'quantity'), col('issued_value', 'money'), extra('difference', 'quantity'), col('difference_value', 'money')],
  },
  // Unit 14.4: events by type and status whose first day falls in the range, their people (each day at the
  // higher of guaranteed and actual), what their accounts were charged before tax and (Unit 15.6) their costs and margin
  events: {
    asOf: false,
    columns: [col('type', 'enum'), col('status', 'enum'), col('events', 'count'), extra('event_days', 'count'), extra('guaranteed', 'count'), col('headcount', 'count'), col('revenue', 'money'), col('costs', 'money'), col('margin', 'money')],
  },
};

/** Night audit's revenue by charge code for the closed day (once the daily revenue report). */
/** The night audit report's vendor payments by method (Unit 15.3): settled, TDS withheld, and paid out. */
export const VENDOR_PAYMENTS_BY_METHOD: ReportColumn[] = [col('method', 'enum'), col('payments', 'count'), col('amount', 'money'), col('tds', 'money'), col('paid_out', 'money')];
export const REVENUE_BY_CODE: ReportColumn[] = [col('code', 'text'), col('name', 'text'), col('net', 'money'), col('tax', 'money'), col('total', 'money')];

/** The reports a property in this country can see: every market's, and its own market's. */
export function reportsFor(country: string): ReportName[] {
  const market = marketOf(country);
  return REPORTS.filter(report => !REPORT_SPEC[report].market || REPORT_SPEC[report].market === market);
}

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

/** Make night audit's report of a closed day again (when storage was off, or the file failed). */
export const ExportNightAuditInput = z.object({ date: isoDate, locale: z.enum(['en', 'ne']) });
export type ExportNightAuditData = z.output<typeof ExportNightAuditInput>;

export const DownloadExportInput = z.object({ exportId: z.uuid() });
export type DownloadExportData = z.output<typeof DownloadExportInput>;
