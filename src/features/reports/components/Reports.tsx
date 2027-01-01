'use client';

import type { ExportName, ReportColumn, ReportName, ReportValue } from '../model';
import type { ReportsView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';
import { fromMilli } from '@/utils/quantity';
import { PAGE_ROWS, REPORT_SPEC } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Props = {
  data: ReportsView;
  /** The reports this property's market has (Unit 11.1: Nepal adds IRD's). */
  reports: readonly ReportName[];
  /** Why the range asked for wasn't used (the default is shown instead). */
  rangeError: 'before_from' | 'too_long' | null;
  businessDate: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  exportReport: PropertyAction;
  downloadExport: PropertyAction;
  /** How often to refresh while an export is being made, in ms. */
  pollMs?: number;
};

const cell = 'px-3 py-2 sm:px-4';
/** Secondary columns: phones drop them rather than reflowing the table. The first column never is. */
const wide = 'hidden sm:table-cell';
const NUMERIC = new Set<ReportColumn['kind']>(['money', 'count', 'bps', 'quantity']);
/** Short names that read better on one line (a guest, an agency, "BAR · CP"); long text such as reasons wraps. */
const ONE_LINE = new Set(['guest', 'booked_by', 'plan', 'source']);

/**
 * Reports by business date (FR-14.5, FR-12.3, Unit 4.11): one report at a time over a range (or as of a
 * date), totals in the footer, and exports to CSV or Excel made in the background and listed to download.
 */
export function Reports(props: Props) {
  const t = useTranslations('Reports');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { table, exports } = props.data;
  const spec = REPORT_SPEC[table.report];
  const base = `/dashboard/${props.property.propertySlug}/reports`;
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const range = (from: string, to: string) => (from === to ? formatAd(to, locale) : `${formatAd(from, locale)} – ${formatAd(to, locale)}`);
  const preparing = exports.some(e => e.status === 'pending');
  const pollMs = props.pollMs ?? 3000;

  // Exports are made by the worker: refresh until none is still being prepared
  useEffect(() => {
    if (!preparing) {
      return;
    }
    const timer = setInterval(() => router.refresh(), pollMs);
    return () => clearInterval(timer);
  }, [preparing, pollMs, router]);

  const show = (column: ReportColumn, value: ReportValue | undefined) => {
    if (value === null || value === undefined) {
      return '';
    }
    switch (column.kind) {
      case 'money':
        return formatMoney(BigInt(String(value)), props.currency, locale, { symbol: false });
      case 'count':
        return digits(String(value));
      case 'quantity':
        return digits(fromMilli(BigInt(String(value))));
      case 'bps':
        return digits(new Intl.NumberFormat('en', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((typeof value === 'number' ? value : 0) / 10000));
      case 'date':
        return formatAd(String(value), locale);
      case 'enum':
        return t(`value_${value}` as 'value_cash');
      default:
        return String(value);
    }
  };

  const requestExport = (format: 'csv' | 'xlsx') => {
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await props.exportReport({ ...props.property, input: { report: table.report, from: table.from, to: table.to, format, locale }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        setNotice(t('export_queued'));
      } else {
        setError(result.error.fieldErrors?.format?.[0] === 'storage' ? t('export_storage') : t('export_failed'));
      }
      router.refresh();
    });
  };

  const download = (exportId: string) => {
    setError(null);
    startBusy(async () => {
      const result = await props.downloadExport({ ...props.property, input: { exportId }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        window.location.assign((result.data as { url: string }).url);
      } else {
        setError(t('download_failed'));
      }
    });
  };

  const name = (report: ExportName) => t(`report_${report}`);
  // Switching report keeps the range
  const href = (report: ReportName) => `${base}?report=${report}&from=${table.from}&to=${table.to}`;

  return (
    <div className="space-y-6">
      <nav aria-label={t('title_bar')} className="-mx-1 overflow-x-auto">
        <ul className="flex gap-1 border-b text-sm whitespace-nowrap">
          {props.reports.map(report => (
            <li key={report}>
              <Link
                href={href(report)}
                aria-current={report === table.report ? 'page' : undefined}
                className={`
                  -mb-px inline-block border-b-2 px-3 py-2
                  focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-ring
                  ${report === table.report
              ? 'border-foreground font-medium'
              : `
                border-transparent text-muted-foreground
                hover:text-foreground
              `}
                `}
              >
                {name(report)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="report" value={table.report} />
          {spec.asOf
            ? <input type="hidden" name="from" value={table.to} />
            : (
                <div className="space-y-1.5">
                  <Label htmlFor="report-from">{t('from')}</Label>
                  <Input
                    id="report-from"
                    name="from"
                    type="date"
                    className="w-40 num"
                    defaultValue={table.from}
                    max={props.businessDate}
                    required
                  />
                </div>
              )}
          <div className="space-y-1.5">
            <Label htmlFor="report-to">{spec.asOf ? t('as_of') : t('to')}</Label>
            <Input id="report-to" name="to" type="date" className="w-40 num" defaultValue={table.to} max={props.businessDate} required />
          </div>
          <Button type="submit" variant="outline">{t('show')}</Button>
        </form>
        <div className="flex gap-2">
          <Button type="button" variant="outline" pending={busy} disabled={!props.data.canExport} onClick={() => requestExport('csv')}>{t('export_csv')}</Button>
          <Button type="button" variant="outline" pending={busy} disabled={!props.data.canExport} onClick={() => requestExport('xlsx')}>{t('export_xlsx')}</Button>
        </div>
      </div>

      {props.rangeError && <p role="alert" className="text-sm text-destructive">{t(`range_${props.rangeError}`)}</p>}
      {!props.data.canExport && <p className="text-sm text-muted-foreground">{t('export_storage')}</p>}
      <p aria-live="polite" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <section aria-labelledby="report-title" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="report-title" className="text-base font-semibold">{name(table.report)}</h2>
          <p className="num text-sm text-muted-foreground">{range(table.from, table.to)}</p>
        </div>
        <p className="max-w-prose text-sm text-muted-foreground">{t(`hint_${table.report}`)}</p>
        {table.rows.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-3 text-sm
                text-muted-foreground
              "
              >
                {table.report === 'occupancy' ? t('empty_occupancy') : t('empty')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('caption', { report: name(table.report), range: range(table.from, table.to) })}</caption>
                  <thead className="
                    border-b text-left text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      {table.columns.map(column => (
                        <th
                          key={column.key}
                          scope="col"
                          className={`
                            ${cell}
                            ${column.secondary ? wide : ''}
                            font-medium whitespace-nowrap
                            ${NUMERIC.has(column.kind) ? 'text-right' : ''}
                          `}
                        >
                          {t(`col_${column.key}` as 'col_date')}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {table.rows.map((row, index) => (
                      // eslint-disable-next-line react/no-array-index-key -- report rows have no id; their order is fixed
                      <tr key={index}>
                        {table.columns.map(column => (
                          <td
                            key={column.key}
                            className={`
                              ${cell}
                              ${column.secondary ? wide : ''}
                              ${NUMERIC.has(column.kind) || column.kind === 'date' || column.key === 'code' || column.key === 'room' || column.key === 'confirmation'
                            ? 'num whitespace-nowrap'
                            : ''}
                              ${NUMERIC.has(column.kind) ? 'text-right' : ''}
                              ${ONE_LINE.has(column.key) ? 'whitespace-nowrap' : ''}
                            `}
                          >
                            {show(column, row[column.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  {table.totals && (
                    <tfoot className="border-t font-medium">
                      <tr>
                        {table.columns.map((column, index) => (
                          <td
                            key={column.key}
                            className={`
                              ${cell}
                              ${column.secondary ? wide : ''}
                              ${NUMERIC.has(column.kind)
                            ? `text-right num whitespace-nowrap`
                            : ''}
                            `}
                          >
                            {index === 0 ? t('total') : show(column, table.totals![column.key])}
                          </td>
                        ))}
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
        {table.truncated && <p className="text-sm text-muted-foreground">{t('truncated', { count: PAGE_ROWS })}</p>}
      </section>

      <section aria-labelledby="exports-title" className="space-y-2">
        <h2 id="exports-title" className="text-base font-semibold">{t('exports_title')}</h2>
        {exports.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-3 text-sm
                text-muted-foreground
              "
              >
                {t('exports_empty')}
              </p>
            )
          : (
              <ul className="divide-y rounded-md border bg-card text-sm">
                {exports.map(item => (
                  <li
                    key={item.id}
                    className="
                      flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2
                    "
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-medium">{name(item.report)}</span>
                      <span className="ml-2 num text-muted-foreground">{range(item.from, item.to)}</span>
                      <span className="block text-muted-foreground">
                        {item.format === 'csv' ? 'CSV' : 'Excel'}
                        {' · '}
                        {item.requestedBy ?? t('by_night_audit')}
                        {item.rowCount !== null && ` · ${t('rows', { count: item.rowCount })}`}
                      </span>
                    </div>
                    <span className={item.status === 'failed'
                      ? `text-xs text-destructive`
                      : `text-xs text-muted-foreground`}
                    >
                      {t(`status_${item.status}`)}
                    </span>
                    {item.status === 'succeeded' && (
                      <Button type="button" size="sm" variant="ghost" pending={busy} aria-label={t('download_aria', { report: name(item.report), range: range(item.from, item.to) })} onClick={() => download(item.id)}>
                        {t('download')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
      </section>
    </div>
  );
}
