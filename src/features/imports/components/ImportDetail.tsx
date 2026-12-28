'use client';

import type { ImportMapping } from '../fields';
import type { ImportBatchView, ImportTemplateView } from '../queries';
import type { ImportReportData } from './ImportReport';
import type { ActionCall, ActionResult } from '@/server/action';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { IMPORT_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { DISCARDABLE_STATUSES, MAPPABLE_STATUSES, REPORT_STATUSES } from '../model';
import { ColumnMapper } from './ColumnMapper';
import { ImportReport } from './ImportReport';
import { isWorking, useImportWords, useRefreshWhile } from './importWords';

type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

export type ImportDetailData = {
  batch: ImportBatchView;
  columns: string[];
  preview: { rowNo: number; cells: string[] }[];
  mapping: ImportMapping | null;
  templateId: string | null;
  currency: string | null;
  country: string | null;
  templates: ImportTemplateView[];
};

/**
 * One import (Units 6.1–6.2): where it stands and what the file held. While the worker reads the file the
 * page refreshes by itself; a file it couldn't read says why and what to do. A read file has its columns
 * matched to fields here; other stages show the file's first rows as read.
 */
export function ImportDetail(props: {
  detail: ImportDetailData;
  /** The checked rows' page, once the batch is validated (Unit 6.3). */
  report: ImportReportData | null;
  timezone: string;
  discard: OrgAction;
  saveMapping: OrgAction;
  saveTemplate: OrgAction;
  validate: OrgAction;
  commit: OrgAction;
  rollback: OrgAction;
  problemsFile: (batchId: string) => Promise<{ fileName: string; csv: string } | null>;
}) {
  const t = useTranslations('Imports');
  const words = useImportWords(props.timezone);
  const router = useRouter();
  const { batch, columns, preview } = props.detail;
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useRefreshWhile(isWorking(batch.status));
  // Literal keys, so the i18n check sees every one
  const reasons: Record<string, string> = {
    empty: t('error_empty'),
    unreadable: t('error_unreadable'),
    too_many_rows: t('error_too_many_rows'),
    too_many_columns: t('error_too_many_columns'),
    file_missing: t('error_file_missing'),
    storage: t('storage_body'),
  };
  const done = (batch.counts.committed ?? 0) + (batch.counts.linked ?? 0) + (batch.counts.failed ?? 0);
  const working = batch.status === 'validating'
    ? { title: t('checking_title'), body: t('checking_body') }
    : batch.status === 'committing'
      ? { title: t('committing_title'), body: t('committing_body') }
      : batch.status === 'rolling_back'
        ? { title: t('rolling_back_title'), body: t('rolling_back_body') }
        : { title: t('reading_title'), body: t('reading_body') };
  const discardable = (DISCARDABLE_STATUSES as readonly string[]).includes(batch.status);
  const mappable = (MAPPABLE_STATUSES as readonly string[]).includes(batch.status) && columns.length > 0;
  const mapper = (
    <ColumnMapper
      batchId={batch.id}
      entity={batch.entity}
      columns={columns}
      preview={preview}
      currency={props.detail.currency}
      country={props.detail.country}
      mapping={props.detail.mapping}
      templateId={props.detail.templateId}
      templates={props.detail.templates}
      save={props.saveMapping}
      saveTemplate={props.saveTemplate}
      validate={props.validate}
    />
  );

  const discard = async () => {
    setPending(true);
    setError(null);
    const result = await props.discard({ input: { batchId: batch.id } });
    setPending(false);
    setConfirming(false);
    if (result.ok) {
      router.refresh();
      return;
    }
    setError(result.error.code === 'CONFLICT' ? t('error_discard_late') : t('error_generic'));
  };

  // Figures are set in the tabular face; the status is a word
  const facts: { label: string; value: React.ReactNode; figure?: false }[] = [
    { label: t('fact_status'), value: <StatusBadge tone={IMPORT_TONE[batch.status]}>{words.status(batch.status)}</StatusBadge>, figure: false },
    { label: t('fact_rows'), value: batch.rows === null ? '–' : words.count(batch.rows) },
    { label: t('fact_skipped'), value: batch.skippedEmpty === null ? '–' : words.count(batch.skippedEmpty) },
    { label: t('fact_columns'), value: columns.length === 0 ? '–' : words.count(columns.length) },
    { label: t('fact_size'), value: `${batch.fileFormat.toUpperCase()} · ${words.size(batch.fileBytes)}` },
    { label: t('fact_uploaded'), value: words.time(batch.createdAt) },
  ];

  return (
    <>
      <Link
        href="/dashboard/imports"
        className="
          mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground
          transition-colors
          hover:text-foreground
          focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-ring
          print:hidden
        "
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        {t('back')}
      </Link>
      <PageHeader
        title={batch.fileName}
        description={`${words.entity(batch.entity)} · ${batch.propertyName ?? t('all_properties')}`}
        actions={discardable && !confirming && (
          <Button type="button" variant="outline" onClick={() => setConfirming(true)}>{t('discard')}</Button>
        )}
      />

      {confirming && (
        <div
          role="alertdialog"
          aria-labelledby="discard-question"
          className="
            mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md
            border bg-card px-4 py-3 text-sm
          "
        >
          <p id="discard-question">{t('discard_confirm')}</p>
          <div className="flex gap-2">
            {/* The question takes focus on its safe answer, so Enter never discards by accident */}
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)} autoFocus>{t('discard_keep')}</Button>
            <Button type="button" variant="destructive" size="sm" pending={pending} onClick={() => void discard()}>{t('discard')}</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}

      <dl className="
        mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border
        sm:grid-cols-3
        lg:grid-cols-6
      "
      >
        {facts.map(fact => (
          <div key={fact.label} className="bg-card px-4 py-3">
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className={fact.figure === false
              ? 'mt-1 text-sm'
              : `mt-1 num text-sm font-medium`}
            >
              {fact.value}
            </dd>
          </div>
        ))}
      </dl>

      {isWorking(batch.status) && (
        <div
          role="status"
          className="
            flex items-start gap-3 rounded-md border bg-card px-4 py-3 text-sm
          "
        >
          <Loader2
            aria-hidden="true"
            className="
              mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground
              motion-reduce:animate-none
            "
          />
          <div>
            <p className="font-medium">{working.title}</p>
            <p className="mt-0.5 text-muted-foreground">{working.body}</p>
            {batch.status === 'committing' && (
              <p className="mt-1 num text-muted-foreground">
                {t('committing_progress', { done: words.count(done), total: words.count(batch.counts.valid ?? 0) })}
              </p>
            )}
          </div>
        </div>
      )}

      {batch.status === 'failed' && (
        <div
          role="alert"
          className="
            rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3
            text-sm
          "
        >
          <p className="font-medium">{t('failed_title')}</p>
          <p className="mt-0.5 text-muted-foreground">{reasons[batch.error ?? ''] ?? t('error_generic')}</p>
        </div>
      )}

      {batch.status === 'discarded' && (
        <p className="
          rounded-md border bg-card px-4 py-3 text-sm text-muted-foreground
        "
        >
          {t('discarded_body')}
        </p>
      )}

      {(REPORT_STATUSES as readonly string[]).includes(batch.status) && props.report && props.detail.mapping && (
        <ImportReport
          batch={batch}
          columns={columns}
          mapping={props.detail.mapping}
          currency={props.detail.currency}
          report={props.report}
          timezone={props.timezone}
          validate={props.validate}
          commit={props.commit}
          rollback={props.rollback}
          problemsFile={props.problemsFile}
        />
      )}

      {mappable && (batch.status === 'validated'
        ? (
            <details className="group mt-8 border-t pt-4">
              <summary className="
                cursor-pointer text-sm font-medium text-muted-foreground
                hover:text-foreground
                focus-visible:outline-2 focus-visible:outline-offset-2
                focus-visible:outline-ring
              "
              >
                {t('change_mapping')}
              </summary>
              <div className="mt-4">{mapper}</div>
            </details>
          )
        : mapper)}

      {!mappable && preview.length > 0 && (
        <section aria-labelledby="preview-heading" className="space-y-3">
          <div>
            <h2 id="preview-heading" className="text-base font-semibold">{t('preview_title')}</h2>
            <p className="text-sm text-muted-foreground">{t('preview_body', { shown: words.count(preview.length) })}</p>
          </div>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('preview_caption', { shown: preview.length })}</caption>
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
                  {columns.map(column => (
                    <th
                      key={column}
                      scope="col"
                      className="
                        max-w-56 truncate px-3 py-2 font-medium
                        whitespace-nowrap
                      "
                    >
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {preview.map(row => (
                  <tr key={row.rowNo}>
                    <th
                      scope="row"
                      className="
                        px-3 py-1.5 text-right num font-normal
                        text-muted-foreground
                      "
                    >
                      {row.rowNo}
                    </th>
                    {columns.map((column, i) => (
                      <td
                        key={column}
                        title={row.cells[i] || undefined}
                        className="
                          max-w-56 truncate px-3 py-1.5 whitespace-nowrap
                        "
                      >
                        {row.cells[i] || <span className="text-muted-foreground">–</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
