'use client';

import type { ImportMapping } from '../fields';
import type { ImportBatchView, ReportFilter, ReportRow } from '../queries';
import type { Tone } from '@/components/statusTones';
import type { ActionCall, ActionResult } from '@/server/action';
import { CircleAlert, Download, TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusBadge } from '@/components/StatusBadge';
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
 * A batch's rows and what became of them. Checked (FR-15.3, Unit 6.3): how many are ready, how many won't be
 * imported and why, what importing will create, and the button to import. Imported (FR-15.4–15.5, Unit 6.4):
 * what was created, linked or refused, and the rollback, with what blocks it. The rows are filterable and
 * paged, with a problems file to fix the spreadsheet from.
 */
export function ImportReport(props: {
  batch: ImportBatchView;
  columns: string[];
  mapping: ImportMapping;
  currency: string | null;
  report: ImportReportData;
  timezone: string;
  validate: OrgAction;
  commit: OrgAction;
  rollback: OrgAction;
  problemsFile: (batchId: string) => Promise<{ fileName: string; csv: string } | null>;
}) {
  const t = useTranslations('Imports');
  const words = useFieldWords();
  const counts = useImportWords(props.timezone).count;
  const router = useRouter();
  const { batch, report } = props;
  const [busy, setBusy] = useState<'download' | 'check' | 'commit' | 'rollback' | null>(null);
  const [confirming, setConfirming] = useState(false);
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

  const run = async (kind: 'commit' | 'rollback', act: OrgAction) => {
    setBusy(kind);
    setFailure(null);
    const result = await act({ input: { batchId: batch.id } });
    if (result.ok) {
      // Stays busy: the page refreshes into the working state
      router.refresh();
      return;
    }
    setBusy(null);
    setConfirming(false);
    setFailure(result.error.code === 'FORBIDDEN' ? t('error_import_forbidden') : result.error.code === 'CONFLICT' ? t('error_import_late') : t('error_generic'));
  };

  const stage = batch.status === 'committed' || batch.status === 'rolled_back' ? batch.status : 'validated';
  const refused = n('invalid') + n('failed');
  // Literal keys, so the i18n check sees every one
  const rowStatus: Record<ReportRow['status'], { word: string; tone: Tone }> = {
    pending: { word: t('row_ready'), tone: 'neutral' },
    valid: { word: t('row_ready'), tone: 'neutral' },
    invalid: { word: t('row_refused'), tone: 'danger' },
    committed: { word: t('row_imported'), tone: 'ok' },
    skipped: { word: t('row_linked'), tone: 'info' },
    rolled_back: { word: t('row_removed'), tone: 'neutral' },
  };
  const blockReasons: Record<string, string> = {
    stay_started: t('blocked_stay_started'),
    stay_ended: t('blocked_stay_ended'),
    stay_billed: t('blocked_stay_billed'),
    stay_ordered: t('blocked_stay_ordered'),
    room_in_use: t('blocked_room_in_use'),
    room_type_in_use: t('blocked_room_type_in_use'),
    rooms_sold: t('blocked_rooms_sold'),
    guest_has_stays: t('blocked_guest_has_stays'),
    item_ordered: t('blocked_item_ordered'),
  };

  const creates = stage !== 'validated'
    ? []
    : [
        n('newRoomTypes') > 0 && t('create_room_types', { count: n('newRoomTypes') }),
        n('newCategories') > 0 && t('create_categories', { count: n('newCategories') }),
        (n('newGuests') > 0 || n('linkedGuests') > 0) && t('create_guests', { count: n('newGuests'), linked: n('linkedGuests') }),
      ].filter(Boolean);

  const refusedTile = { key: 'invalid', label: t('tile_invalid'), value: refused, tone: refused > 0 ? 'text-destructive' : '' };
  const tiles = stage === 'validated'
    ? [
        { key: 'valid', label: t('tile_valid'), value: n('valid'), tone: '' },
        refusedTile,
        { key: 'warnings', label: t('tile_warnings'), value: n('warnings'), tone: n('warnings') > 0 ? 'text-signal-warn' : '' },
      ]
    : [
        stage === 'committed'
          ? { key: 'committed', label: t('tile_imported'), value: n('committed'), tone: '' }
          : { key: 'removed', label: t('tile_removed'), value: n('rolledBack'), tone: '' },
        // Only a guests import links rows to records it doesn't create
        ...(batch.entity === 'guests' ? [{ key: 'linked', label: t('tile_linked'), value: n('linked'), tone: '' }] : []),
        refusedTile,
      ];
  const filters: { filter: ReportFilter; label: string; count: number }[] = [
    { filter: 'all', label: t('filter_all'), count: n('rows') },
    { filter: 'invalid', label: t('filter_invalid'), count: refused },
    { filter: 'warnings', label: t('filter_warnings'), count: n('warnings') },
  ];
  const last = report.first + report.rows.length - 1;

  return (
    <section aria-labelledby="report-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-2xl">
          <h2 id="report-heading" className="text-base font-semibold">
            {stage === 'validated' ? t('report_title') : stage === 'committed' ? t('result_title') : t('rolled_back_title')}
          </h2>
          <p className="text-sm text-pretty text-muted-foreground">
            {stage === 'committed'
              ? t('result_body')
              : stage === 'rolled_back'
                ? t('rolled_back_body')
                : n('valid') === 0 ? t('report_body_none') : refused > 0 ? t('report_body_problems') : t('report_body_clean')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {refused + n('warnings') > 0 && (
            <Button type="button" variant="outline" pending={busy === 'download'} disabled={busy !== null && busy !== 'download'} onClick={() => void download()}>
              <Download aria-hidden="true" />
              {t('download_problems')}
            </Button>
          )}
          {stage === 'validated' && (
            <Button type="button" variant="outline" pending={busy === 'check'} disabled={busy !== null && busy !== 'check'} onClick={() => void checkAgain()}>{t('check_again')}</Button>
          )}
          {stage === 'validated' && n('valid') > 0 && (
            <Button type="button" pending={busy === 'commit'} disabled={busy !== null && busy !== 'commit'} onClick={() => void run('commit', props.commit)}>
              {t('commit_rows', { count: n('valid') })}
            </Button>
          )}
          {stage === 'committed' && !confirming && (
            <Button type="button" variant="outline" disabled={busy !== null} onClick={() => setConfirming(true)}>{t('rollback')}</Button>
          )}
        </div>
      </div>

      {confirming && (
        <div
          role="alertdialog"
          aria-labelledby="rollback-question"
          aria-describedby="rollback-detail"
          className="
            flex flex-wrap items-center justify-between gap-3 rounded-md border
            bg-card px-4 py-3 text-sm
          "
        >
          <div>
            <p id="rollback-question" className="font-medium">{t('rollback_confirm', { count: n('committed') })}</p>
            <p id="rollback-detail" className="mt-0.5 text-muted-foreground">{t('rollback_detail')}</p>
          </div>
          <div className="flex gap-2">
            {/* Focus starts on the safe answer, so Enter never rolls back by accident */}
            <Button type="button" variant="ghost" size="sm" disabled={busy === 'rollback'} onClick={() => setConfirming(false)} autoFocus>{t('rollback_keep')}</Button>
            <Button type="button" variant="destructive" size="sm" pending={busy === 'rollback'} onClick={() => void run('rollback', props.rollback)}>{t('rollback')}</Button>
          </div>
        </div>
      )}
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}

      {stage === 'committed' && batch.blockers.length > 0 && (
        <div
          role="alert"
          className="
            rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3
            text-sm
          "
        >
          <p className="font-medium">{t('blocked_title', { count: batch.blockers.length })}</p>
          <p className="mt-0.5 text-muted-foreground">{t('blocked_body')}</p>
          <ul className="mt-2 space-y-0.5">
            {batch.blockers.slice(0, 20).map(blocker => (
              <li
                key={`${blocker.kind}:${blocker.id}`}
                className="flex flex-wrap gap-x-2"
              >
                {blocker.rowNo !== null && (
                  <span className="num text-muted-foreground">
                    {t('blocked_row', { row: blocker.rowNo })}
                  </span>
                )}
                {blocker.label && <span className="num font-medium">{blocker.label}</span>}
                <span>{blockReasons[blocker.reason] ?? blocker.reason}</span>
              </li>
            ))}
          </ul>
          {batch.blockers.length > 20 && (
            <p className="mt-1 text-muted-foreground">
              {t('blocked_more', { count: batch.blockers.length - 20 })}
            </p>
          )}
        </div>
      )}

      <dl className={cn(`
        grid gap-px overflow-hidden rounded-lg border bg-border
      `, tiles.length === 3
        ? `grid-cols-3`
        : `grid-cols-2`)}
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
                    {stage !== 'validated' && (
                      <th
                        scope="col"
                        className="w-0 px-3 py-2 font-medium"
                      >
                        {t('col_outcome')}
                      </th>
                    )}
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
                      {stage !== 'validated' && (
                        <td className="px-3 py-1.5">
                          <StatusBadge tone={rowStatus[row.status].tone}>{rowStatus[row.status].word}</StatusBadge>
                        </td>
                      )}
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
