'use client';

import type { ImportMapping } from '../fields';
import type { ImportBatchView, ReportFilter, ReportRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { CircleAlert, Download, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { IMPORT_FIELDS } from '../fields';
import { CellProblem, CellValue } from './CellValue';
import { useFieldWords } from './fieldWords';
import { useImportWords } from './importWords';

type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

export type ImportReportData = {
  filter: ReportFilter;
  page: number;
  pages: number;
  total: number;
  first: number;
  rows: ReportRow[];
};

/**
 * What the check found (FR-15.3, Unit 6.3): how many rows are ready, how many won't be imported and why,
 * what importing will create, and the rows themselves, filterable and paged, with a problems file to fix
 * the spreadsheet from.
 */
export function ImportReport(props: {
  batch: ImportBatchView;
  columns: string[];
  mapping: ImportMapping;
  currency: string | null;
  report: ImportReportData;
  timezone: string;
  validate: OrgAction;
  problemsFile: (batchId: string) => Promise<{ fileName: string; csv: string } | null>;
}) {
  const t = useTranslations('Imports');
  const words = useFieldWords();
  const counts = useImportWords(props.timezone).count;
  const router = useRouter();
  const { batch, report } = props;
  const [busy, setBusy] = useState<'download' | 'check' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const n = (key: string) => batch.counts[key] ?? 0;
  const fields = IMPORT_FIELDS[batch.entity].filter(field => props.mapping[field.key]);
  const href = (filter: ReportFilter, page = 1) => {
    const query = new URLSearchParams();
    if (filter !== 'all') {
      query.set('show', filter);
    }
    if (page > 1) {
      query.set('page', String(page));
    }
    const search = query.toString();
    return `/dashboard/imports/${batch.id}${search ? `?${search}` : ''}`;
  };

  const download = async () => {
    setBusy('download');
    setFailure(null);
    const file = await props.problemsFile(batch.id);
    setBusy(null);
    if (!file) {
      setFailure(t('download_failed'));
      return;
    }
    const url = URL.createObjectURL(new Blob([file.csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = file.fileName;
    link.click();
    URL.revokeObjectURL(url);
  };

  const checkAgain = async () => {
    setBusy('check');
    setFailure(null);
    const result = await props.validate({ input: { batchId: batch.id } });
    if (result.ok) {
      router.refresh();
      return;
    }
    setBusy(null);
    setFailure(result.error.code === 'FORBIDDEN' ? t('error_pii') : t('error_generic'));
  };

  const creates = [
    n('newRoomTypes') > 0 && t('create_room_types', { count: n('newRoomTypes') }),
    n('newCategories') > 0 && t('create_categories', { count: n('newCategories') }),
    (n('newGuests') > 0 || n('linkedGuests') > 0) && t('create_guests', { count: n('newGuests'), linked: n('linkedGuests') }),
  ].filter(Boolean);

  const tiles = [
    { key: 'valid', label: t('tile_valid'), value: n('valid'), tone: '' },
    { key: 'invalid', label: t('tile_invalid'), value: n('invalid'), tone: n('invalid') > 0 ? 'text-destructive' : '' },
    { key: 'warnings', label: t('tile_warnings'), value: n('warnings'), tone: n('warnings') > 0 ? 'text-signal-warn' : '' },
  ];
  const filters: { filter: ReportFilter; label: string; count: number }[] = [
    { filter: 'all', label: t('filter_all'), count: n('rows') },
    { filter: 'invalid', label: t('filter_invalid'), count: n('invalid') },
    { filter: 'warnings', label: t('filter_warnings'), count: n('warnings') },
  ];
  const last = report.first + report.rows.length - 1;

  return (
    <section aria-labelledby="report-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-2xl">
          <h2 id="report-heading" className="text-base font-semibold">{t('report_title')}</h2>
          <p className="text-sm text-pretty text-muted-foreground">
            {n('invalid') > 0 ? t('report_body_problems') : t('report_body_clean')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {n('invalid') + n('warnings') > 0 && (
            <Button type="button" variant="outline" pending={busy === 'download'} disabled={busy === 'check'} onClick={() => void download()}>
              <Download aria-hidden="true" />
              {t('download_problems')}
            </Button>
          )}
          <Button type="button" variant="outline" pending={busy === 'check'} disabled={busy === 'download'} onClick={() => void checkAgain()}>{t('check_again')}</Button>
        </div>
      </div>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}

      <dl className="
        grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border
      "
      >
        {tiles.map(tile => (
          <div key={tile.key} className="bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">{tile.label}</dt>
            <dd className={cn('mt-1 num text-xl font-semibold', tile.tone)}>{counts(tile.value)}</dd>
          </div>
        ))}
      </dl>
      {creates.length > 0 && <p className="text-sm text-muted-foreground">{creates.join(' ')}</p>}

      <nav
        aria-label={t('filter_label')}
        className="flex flex-wrap gap-1 border-b"
      >
        {filters.map(item => (
          <Link
            key={item.filter}
            href={href(item.filter)}
            aria-current={report.filter === item.filter ? 'page' : undefined}
            className="
              -mb-px inline-flex items-center gap-1.5 border-b-2
              border-transparent px-3 py-2 text-sm text-muted-foreground
              transition-colors
              hover:text-foreground
              focus-visible:outline-2 focus-visible:outline-offset-2
              focus-visible:outline-ring
              aria-[current=page]:border-foreground
              aria-[current=page]:font-medium
              aria-[current=page]:text-foreground
            "
          >
            {item.label}
            <span className="num text-xs text-muted-foreground">{counts(item.count)}</span>
          </Link>
        ))}
      </nav>

      {report.rows.length === 0
        ? <p className="py-6 text-center text-sm text-muted-foreground">{t('report_empty')}</p>
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('report_caption', { first: report.first, last, total: report.total })}</caption>
                <thead className="
                  border-b bg-muted/40 text-left text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th
                      scope="col"
                      className="w-0 px-3 py-2 text-right font-medium"
                    >
                      {t('col_row')}
                    </th>
                    {fields.map(field => (
                      <th
                        key={field.key}
                        scope="col"
                        className="px-3 py-2 font-medium whitespace-nowrap"
                      >
                        {words.label(field.key)}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_problems')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {report.rows.map(row => (
                    <tr key={row.rowNo} className="align-top">
                      <th
                        scope="row"
                        className="
                          px-3 py-1.5 text-right num font-normal
                          text-muted-foreground
                        "
                      >
                        {row.rowNo}
                      </th>
                      {fields.map((field) => {
                        const error = row.errors[field.key];
                        return (
                          <td
                            key={field.key}
                            className="
                              max-w-48 truncate px-3 py-1.5 whitespace-nowrap
                            "
                          >
                            {error
                              ? <CellProblem raw={row.cells[props.columns.indexOf(props.mapping[field.key]!.column)] ?? ''} reason={words.problem(error)} />
                              : <CellValue field={field} value={row.values[field.key]} currency={props.currency} />}
                          </td>
                        );
                      })}
                      <td className="min-w-64 px-3 py-1.5">
                        <ul className="space-y-0.5">
                          {Object.entries(row.errors).map(([field, code]) => (
                            <li
                              key={field}
                              className="flex gap-1.5 text-destructive"
                            >
                              <CircleAlert
                                aria-hidden="true"
                                className="mt-0.5 size-3.5 shrink-0"
                              />
                              <span>{`${words.label(field)}: ${words.problem(code)}`}</span>
                            </li>
                          ))}
                          {Object.entries(row.warnings).map(([field, code]) => (
                            <li
                              key={field}
                              className="flex gap-1.5 text-signal-warn"
                            >
                              <TriangleAlert
                                aria-hidden="true"
                                className="mt-0.5 size-3.5 shrink-0"
                              />
                              <span>{`${words.label(field)}: ${words.problem(code)}`}</span>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      {report.total > 0 && (
        <div className="
          flex flex-wrap items-center justify-between gap-3 text-sm
        "
        >
          <p className="text-muted-foreground">{t('report_range', { first: counts(report.first), last: counts(last), total: counts(report.total) })}</p>
          {report.pages > 1 && (
            <div className="flex gap-2">
              {report.page > 1 && (
                <Button asChild variant="outline" size="sm"><Link href={href(report.filter, report.page - 1)}>{t('page_previous')}</Link></Button>
              )}
              {report.page < report.pages && (
                <Button asChild variant="outline" size="sm"><Link href={href(report.filter, report.page + 1)}>{t('page_next')}</Link></Button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
