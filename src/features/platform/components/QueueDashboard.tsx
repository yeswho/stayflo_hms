'use client';

import type { Inspector, InspectorFilters, QueueActions, QueueOverview } from '../model';
import { Play, RotateCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { PageHeader } from '@/components/PageHeader';
import { StatStrip } from '@/components/StatStrip';
import { StatusBadge, StatusDot } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { JOB_TONE, LAG_WARN_SECONDS } from '../model';
import { QueueInspector } from './QueueInspector';
import { alertsFor, duration, secondsSince, utc } from './queueWords';

const REFRESH_MS = 5_000;
const BASE = '/admin/queues';

/**
 * The platform queue dashboard (FR-17.3): health of Redis, the outbox relay, every BullMQ queue and scheduler,
 * then the job_run / outbox inspector. Live mode re-renders the server page every 5 s while the tab is visible.
 */
export function QueueDashboard(props: {
  overview: QueueOverview;
  inspector: Inspector;
  filters: InspectorFilters;
  orgs: { id: string; name: string }[];
  canManage: boolean;
  actions: QueueActions;
}) {
  const t = useTranslations('AdminQueues');
  const router = useRouter();
  const [live, setLive] = useState(true);
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const { overview } = props;

  useEffect(() => {
    if (!live) {
      return undefined;
    }
    const tick = () => {
      if (!document.hidden) {
        startRefresh(() => router.refresh());
      }
    };
    const timer = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [live, router]);

  const alerts = alertsFor(overview);
  const { redis, outbox, jobs } = overview;
  const evicts = redis.ok && redis.evictionPolicy !== null && redis.evictionPolicy !== 'noeviction';
  const policy = <span className={cn(evicts && 'text-signal-danger')}>{redis.ok ? (redis.evictionPolicy ?? '—') : '—'}</span>;
  const ago = (at: string) => t('ago', { time: duration(secondsSince(at, overview.generatedAt)) });

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={(
          <>
            <span className="num text-xs text-muted-foreground" aria-live="off">
              {t('updated', { time: utc(overview.generatedAt) })}
            </span>
            <Button
              type="button"
              variant={live ? 'secondary' : 'outline'}
              size="sm"
              aria-pressed={live}
              onClick={() => setLive(on => !on)}
            >
              <StatusDot tone={live ? 'ok' : 'neutral'} />
              {live ? t('live_on') : t('live_off')}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={refresh} aria-busy={refreshing} disabled={refreshing}>
              <RotateCw
                aria-hidden="true"
                className={cn(refreshing && `motion-safe:animate-spin`)}
              />
              {t('refresh')}
            </Button>
          </>
        )}
      />

      <section aria-labelledby="queue-attention" className="mb-6">
        <h2 id="queue-attention" className="sr-only">{t('attention')}</h2>
        {alerts.length === 0
          ? (
              <p className="
                flex items-center gap-2 text-sm text-muted-foreground
              "
              >
                <StatusDot tone="ok" />
                {t('all_clear')}
              </p>
            )
          : (
              <ul className="divide-y rounded-lg border bg-card text-sm">
                {alerts.map(alert => (
                  <li
                    key={alert.id}
                    className="flex items-start gap-2.5 px-4 py-2.5"
                  >
                    <StatusDot tone={alert.tone} className="mt-1.5" />
                    <span>
                      <span className="font-medium">{t(`alert_${alert.id}`, alert.values ?? {})}</span>
                      {' '}
                      <span className="text-muted-foreground">{t(`alert_${alert.id}_fix`)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
      </section>

      <StatStrip
        label={t('stats_label')}
        stats={[
          {
            label: t('stat_redis'),
            value: redis.ok ? `${redis.latencyMs} ms` : t('down'),
            hint: redis.ok ? t('stat_redis_hint', { version: redis.version ?? '?', endpoint: redis.endpoint }) : redis.endpoint,
          },
          {
            label: t('stat_outbox'),
            value: outbox.due,
            hint: outbox.oldestDueSeconds === null
              ? t('stat_outbox_idle', { count: outbox.dispatchedLastHour })
              : t('stat_outbox_wait', { wait: duration(outbox.oldestDueSeconds) }),
          },
          { label: t('stat_dead'), value: jobs.dead, hint: t('stat_dead_hint', { failed: jobs.failed }) },
          { label: t('stat_running'), value: jobs.running, hint: t('stat_running_hint', { stuck: jobs.stuck }) },
        ]}
      />

      <div className="
        mt-6 grid gap-6
        xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]
      "
      >
        <div className="min-w-0">
          <section aria-labelledby="queue-queues">
            <SectionHeading id="queue-queues" title={t('queues')} hint={t('queues_hint')} />
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_queue')}</th>
                    {(['workers', 'waiting', 'active', 'delayed', 'failed', 'completed'] as const).map(column => (
                      <th
                        key={column}
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t(`col_${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!redis.ok && (
                    <tr className="border-t">
                      <td
                        colSpan={7}
                        className="px-3 py-4 text-muted-foreground"
                      >
                        {t('redis_unreachable', { endpoint: redis.endpoint })}
                        <span className="mt-1 block num text-xs break-all">{redis.error}</span>
                      </td>
                    </tr>
                  )}
                  {overview.queues.map(queue => (
                    <tr key={queue.name} className="border-t">
                      <th
                        scope="row"
                        className="px-3 py-2 text-left font-medium"
                      >
                        <span className="num">{queue.name}</span>
                        {queue.paused && (
                          <StatusBadge
                            tone="warn"
                            className="ml-2"
                          >
                            {t('paused')}
                          </StatusBadge>
                        )}
                      </th>
                      <Count value={queue.workers} tone={queue.workers === 0 ? 'danger' : undefined} />
                      <Count value={queue.counts.waiting + queue.counts.prioritized} />
                      <Count value={queue.counts.active} />
                      <Count value={queue.counts.delayed} />
                      <Count value={queue.counts.failed} tone={queue.counts.failed > 0 ? 'danger' : undefined} />
                      <Count value={queue.counts.completed} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section aria-labelledby="queue-topics" className="mt-6">
            <SectionHeading id="queue-topics" title={t('topics')} hint={t('topics_hint')} />
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-2xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_topic')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_queue')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_attempts')}</th>
                    {(['succeeded', 'failed', 'dead', 'running'] as const).map(status => (
                      <th
                        key={status}
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t(`status_${status}`)}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_last_finished')}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.topics.map(topic => (
                    <tr key={topic.topic} className="border-t">
                      <th
                        scope="row"
                        className="px-3 py-1.5 text-left font-normal"
                      >
                        <Link
                          href={`${BASE}?topic=${encodeURIComponent(topic.topic)}`}
                          scroll={false}
                          className="
                            rounded-sm num underline-offset-4
                            hover:underline
                            focus-visible:ring-2 focus-visible:ring-ring
                            focus-visible:outline-none
                          "
                        >
                          {topic.topic}
                        </Link>
                      </th>
                      <td className="px-3 py-1.5 num text-muted-foreground">{topic.queue}</td>
                      <Count value={topic.attempts} />
                      <Count value={topic.last24h.succeeded} />
                      <Count value={topic.last24h.failed} tone={topic.last24h.failed > 0 ? 'warn' : undefined} />
                      <Count value={topic.last24h.dead} tone={topic.last24h.dead > 0 ? 'danger' : undefined} />
                      <Count value={topic.last24h.running} />
                      <td className="
                        px-3 py-1.5 text-right num text-xs text-muted-foreground
                      "
                      >
                        {topic.lastFinishedAt ? ago(topic.lastFinishedAt) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="grid min-w-0 gap-6">
          <section aria-labelledby="queue-redis">
            <SectionHeading id="queue-redis" title={t('redis')} />
            <Facts
              rows={redis.ok
                ? [
                    [t('redis_endpoint'), redis.endpoint],
                    [t('redis_version'), redis.version ?? '—'],
                    [t('redis_uptime'), redis.uptimeSeconds === null ? '—' : duration(redis.uptimeSeconds)],
                    [t('redis_memory'), redis.maxMemory ? `${redis.usedMemory} / ${redis.maxMemory}` : (redis.usedMemory ?? '—')],
                    [t('redis_clients'), redis.clients ?? '—'],
                    [t('redis_eviction'), policy],
                  ]
                : [[t('redis_endpoint'), redis.endpoint], [t('redis_error'), redis.error]]}
            />
          </section>
          <section aria-labelledby="queue-outbox">
            <SectionHeading id="queue-outbox" title={t('outbox')} hint={t('outbox_hint')} />
            <Facts
              rows={[
                [t('outbox_pending'), t('outbox_pending_value', { pending: outbox.pending, due: outbox.due, waiting: outbox.waiting, failing: outbox.failing })],
                [t('outbox_oldest'), outbox.oldestDueSeconds === null
                  ? t('none')
                  : (
                      <span
                        key="oldest"
                        className={cn(outbox.oldestDueSeconds > LAG_WARN_SECONDS && `
                          text-signal-warn
                        `)}
                      >
                        {duration(outbox.oldestDueSeconds)}
                      </span>
                    )],
                [t('outbox_next'), utc(outbox.nextAvailableAt)],
                [t('outbox_hour'), outbox.dispatchedLastHour],
                [t('outbox_p95'), outbox.p95LagSeconds === null ? '—' : `${outbox.p95LagSeconds} s`],
                [t('outbox_last_error'), outbox.lastRelayError ?? t('none')],
              ]}
            />
          </section>
        </div>
      </div>

      <section aria-labelledby="queue-schedulers" className="mt-8">
        <SectionHeading id="queue-schedulers" title={t('schedulers')} hint={t('schedulers_hint')} />
        <Schedulers overview={overview} canManage={props.canManage} run={props.actions.runScheduler} ago={ago} />
      </section>

      <section aria-labelledby="queue-inspector" className="mt-8">
        <SectionHeading id="queue-inspector" title={t('inspector')} hint={t('inspector_hint')} />
        <QueueInspector
          inspector={props.inspector}
          filters={props.filters}
          orgs={props.orgs}
          topics={overview.topics.map(topic => topic.topic)}
          now={overview.generatedAt}
          canManage={props.canManage}
          actions={props.actions}
        />
      </section>
    </>
  );
}

function SectionHeading(props: { id: string; title: string; hint?: string }) {
  return (
    <div className="
      mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5
    "
    >
      <h2 id={props.id} className="text-sm font-semibold">{props.title}</h2>
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

/** A right-aligned tabular count: zero and unknown recede, a non-zero problem takes its tone. */
function Count(props: { value: number | null; tone?: 'warn' | 'danger' }) {
  return (
    <td className={cn(
      'px-3 py-1.5 text-right num',
      (props.value === null || props.value === 0) && 'text-muted-foreground',
      props.tone === 'danger' && 'font-medium text-signal-danger',
      props.tone === 'warn' && 'font-medium text-signal-warn',
    )}
    >
      {props.value ?? '—'}
    </td>
  );
}

function Facts(props: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y rounded-lg border bg-card text-sm">
      {props.rows.map(([label, value]) => (
        <div
          key={label}
          className="flex items-baseline justify-between gap-4 px-3 py-1.5"
        >
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 text-right num wrap-break-word">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Schedulers(props: { overview: QueueOverview; canManage: boolean; run: QueueActions['runScheduler']; ago: (at: string) => string }) {
  const t = useTranslations('AdminQueues');
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ id: string; text: string; ok: boolean } | null>(null);

  const run = async (id: string) => {
    setBusy(id);
    const result = await props.run({ input: { id } });
    setBusy(null);
    setNotice(result.ok
      ? { id, ok: true, text: result.data.queued ? t('run_queued', { id }) : t('run_duplicate', { id }) }
      : { id, ok: false, text: result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic') });
    router.refresh();
  };

  return (
    <>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-3xl text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="text-left">
              <th scope="col" className="px-3 py-2 font-medium">{t('col_scheduler')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_pattern')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_registered')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_next')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_last_run')}</th>
              {props.canManage && (
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">
                    {t('col_actions')}
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {props.overview.schedulers.map(scheduler => (
              <tr key={scheduler.id} className="border-t align-top">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <span className="block num font-medium">{scheduler.id}</span>
                  <span className="num text-xs text-muted-foreground">{`${scheduler.topic} · ${scheduler.queue}`}</span>
                </th>
                <td className="px-3 py-2 num whitespace-nowrap">
                  {scheduler.pattern}
                  <span className="ml-1.5 text-xs text-muted-foreground">{scheduler.tz}</span>
                </td>
                <td className="px-3 py-2">
                  {scheduler.registered === null
                    ? <span className="text-muted-foreground">—</span>
                    : (
                        <StatusBadge tone={scheduler.registered ? 'ok' : 'warn'}>
                          {scheduler.registered ? t('registered') : t('not_registered')}
                        </StatusBadge>
                      )}
                </td>
                <td className="px-3 py-2 num whitespace-nowrap">{utc(scheduler.nextRunAt)}</td>
                <td className="px-3 py-2">
                  {scheduler.lastRun
                    ? (
                        <span className="
                          flex flex-wrap items-center gap-x-2 gap-y-1
                        "
                        >
                          <StatusBadge tone={JOB_TONE[scheduler.lastRun.status]}>{t(`status_${scheduler.lastRun.status}`)}</StatusBadge>
                          <span className="num text-xs text-muted-foreground">{props.ago(scheduler.lastRun.at)}</span>
                        </span>
                      )
                    : <span className="text-muted-foreground">{t('never')}</span>}
                </td>
                {props.canManage && (
                  <td className="px-3 py-2 text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => run(scheduler.id)}
                      disabled={busy !== null}
                      aria-busy={busy === scheduler.id}
                      aria-label={t('run_now_label', { id: scheduler.id })}
                    >
                      <Play aria-hidden="true" />
                      {t('run_now')}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p
        role="status"
        className={cn('mt-2 min-h-5 text-xs', notice?.ok === false
          ? `text-signal-danger`
          : `text-muted-foreground`)}
      >
        {notice?.text}
      </p>
    </>
  );
}
