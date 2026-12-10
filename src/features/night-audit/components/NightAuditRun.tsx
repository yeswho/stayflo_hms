'use client';

import type { AuditStep } from '../model';
import type { AuditRunView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Props = {
  run: AuditRunView;
  currency: string;
  timezone: string;
  property: { propertySlug: string; propertyId: string };
  /** null without night_audit.run: no retry button. */
  retry: PropertyAction | null;
  /** How often to refresh while the run is going, in ms. */
  pollMs?: number;
};

const STATUS_CLASS = {
  pending: 'text-muted-foreground',
  running: 'font-medium',
  succeeded: 'text-muted-foreground',
  failed: 'font-medium text-destructive',
} as const;

/**
 * A night audit run's progress (FR-14.2, FR-14.4, Unit 4.10): its six steps in order with what each did,
 * refreshed while it runs. A failed step shows why, with a retry from that step.
 */
export function NightAuditRun(props: Props) {
  const t = useTranslations('NightAudit');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { run } = props;
  const going = run.status === 'pending' || run.status === 'running';
  const pollMs = props.pollMs ?? 2000;
  const digits = (n: number) => (locale === 'ne' ? toDevanagariDigits(String(n)) : String(n));
  const money = (minor: unknown) => formatMoney(BigInt(String(minor ?? '0')), props.currency, locale);
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone: props.timezone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  // Step outputs are JSON: counts and basis points arrive as numbers, money as digit strings
  const int = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
  const percent = (bps: unknown) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(int(bps) / 10000);

  // Polls the server page while the worker runs the steps; stops once the run settles
  useEffect(() => {
    if (!going) {
      return;
    }
    const timer = setInterval(() => router.refresh(), pollMs);
    return () => clearInterval(timer);
  }, [going, pollMs, router]);

  const summary = (step: AuditStep, output: Record<string, unknown>) => {
    switch (step) {
      case 'no_shows':
        return int(output.noShows) > 0
          ? t('out_no_shows', { count: int(output.noShows), fees: money(output.feesMinor) })
          : t('out_no_shows_none');
      case 'room_charges':
        return int(output.posted) > 0
          ? t('out_room_charges', { count: int(output.posted), total: money(output.totalMinor) })
          : t('out_room_charges_none');
      case 'journal':
        return output.entryId ? t('out_journal', { count: int(output.postings) }) : t('out_journal_none');
      case 'statistics':
        return t('out_statistics', { occupancy: percent(output.occupancyBps), adr: money(output.adrMinor), revpar: money(output.revparMinor) });
      case 'close_day':
        return t('out_close_day', { date: formatAd(String(output.businessDate), locale), tasks: int(output.hkTasks) });
      case 'exports':
        return int(output.exports) > 0 ? t('out_exports', { count: int(output.exports) }) : t('out_exports_none');
    }
  };

  const retry = () => {
    if (!props.retry) {
      return;
    }
    const send = props.retry;
    setError(null);
    startBusy(async () => {
      const result = await send({ ...props.property, input: { runId: run.id }, idempotencyKey: crypto.randomUUID() });
      if (!result.ok) {
        setError(result.error.code === 'FORBIDDEN' ? t('error_forbidden_run') : t('error_retry'));
      }
      router.refresh();
    });
  };

  const current = run.steps.findIndex(st => st.status !== 'succeeded');
  const failed = run.steps.find(st => st.status === 'failed');

  return (
    <section aria-labelledby="audit-run" className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="audit-run" className="text-base font-semibold">{t('run_title', { date: formatAd(run.businessDate, locale) })}</h2>
        <p className="text-sm text-muted-foreground">
          {run.startedBy ? t('run_started_by', { name: run.startedBy, time: time(run.startedAt) }) : t('run_scheduled', { time: time(run.startedAt) })}
        </p>
      </div>
      <p
        role="status"
        className={run.status === 'failed'
          ? `text-sm text-destructive`
          : `text-sm`}
      >
        {going && t('run_going', { step: digits(current + 1), total: digits(run.steps.length) })}
        {run.status === 'failed' && failed && t('run_failed', { step: t(`step_${failed.step}`) })}
        {run.status === 'succeeded' && run.finishedAt && t('run_done', { time: time(run.finishedAt) })}
      </p>
      {run.autoAcknowledged > 0 && (
        <p className="text-sm text-muted-foreground">{t('run_auto_acknowledged', { count: run.autoAcknowledged })}</p>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ol className="divide-y rounded-md border bg-card text-sm">
        {run.steps.map((st, index) => (
          <li
            key={st.step}
            className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-2"
            aria-current={going && index === current ? 'step' : undefined}
          >
            <span className="w-5 num text-muted-foreground">{digits(index + 1)}</span>
            <div className="min-w-0 flex-1">
              <span className="font-medium">{t(`step_${st.step}`)}</span>
              {st.status === 'succeeded' && st.output && (
                <span className="block text-muted-foreground">
                  {summary(st.step, st.output)}
                </span>
              )}
              {st.status === 'failed' && (
                <span className="block text-destructive">{t('step_failed')}</span>
              )}
            </div>
            <span className={`
              text-xs
              ${STATUS_CLASS[st.status]}
            `}
            >
              {t(`step_status_${st.status}`)}
              {st.attempts > 1 && <span className="ml-1 num">{t('step_attempts', { count: st.attempts })}</span>}
            </span>
            {st.status === 'failed' && props.retry && (
              <div className="
                flex w-full justify-end
                sm:w-auto
              "
              >
                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={retry}>{t('retry')}</Button>
              </div>
            )}
            {st.status === 'failed' && st.error && (
            // The database's own words, for whoever fixes the cause (often support): not translated
              <details className="w-full pl-9 text-muted-foreground">
                <summary className="
                  cursor-pointer rounded-sm
                  focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-ring
                "
                >
                  {t('technical_detail')}
                </summary>
                <code
                  lang="en"
                  className="mt-1 block num text-xs wrap-break-word"
                >
                  {st.error}
                </code>
              </details>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
