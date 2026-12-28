import type { AdminOverview as Overview } from '../adminQueries';
import { useLocale, useTranslations } from 'next-intl';
import { PageHeader } from '@/components/PageHeader';
import { StatStrip } from '@/components/StatStrip';
import { StatusDot } from '@/components/StatusBadge';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { LAG_WARN_SECONDS } from '../model';
import { overviewAlerts } from './adminWords';
import { duration, secondsSince, utc } from './queueWords';

/** The connection errors Channels has words for; anything else shows as stored. */
const REASONS = new Set(['unauthorized', 'not_found', 'rate_limited', 'rejected', 'unavailable']);

const linkClass = `
  rounded-sm underline-offset-4
  hover:underline
  focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none
`;

/**
 * /admin: what needs a superadmin first, the platform's headline counts, the state of each system the app
 * leans on, and the properties whose business date has drifted from the calendar.
 */
export function AdminOverview(props: { overview: Overview }) {
  const t = useTranslations('AdminOverview');
  const tChannels = useTranslations('Channels');
  const provider = (name: string) => (name === 'channex' || name === 'fake' ? tChannels(`provider_${name}`) : name);
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { overview } = props;
  const alerts = overviewAlerts(overview);
  const { counts, storage, redis, outbox } = overview;
  const ago = (at: string) => t('ago', { time: duration(secondsSince(at, overview.generatedAt)) });

  const storageValue = storage.active
    ? t('storage_target', { label: storage.active.label, provider: t(`provider_${storage.active.provider}`) })
    : storage.env ? t('storage_env') : storage.ready ? t('storage_off_ready', { target: storage.ready.label }) : t('storage_none');

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={<span className="num text-xs text-muted-foreground">{t('updated', { time: utc(overview.generatedAt) })}</span>}
      />

      <section aria-labelledby="overview-attention" className="mb-6">
        <h2 id="overview-attention" className="sr-only">{t('attention')}</h2>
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
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{t(`alert_${alert.id}`, alert.values ?? {})}</span>
                      {' '}
                      <span className="text-muted-foreground">{t(`alert_${alert.id}_fix`)}</span>
                    </span>
                    {alert.href && (
                      <Link
                        href={alert.href}
                        className={cn(linkClass, `shrink-0 text-sm font-medium`)}
                      >
                        {t('open')}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
      </section>

      <StatStrip
        label={t('stats_label')}
        stats={[
          { label: t('stat_organizations'), value: counts.organizations, hint: t('stat_organizations_hint', { count: counts.suspended }) },
          { label: t('stat_properties'), value: counts.properties, hint: t('stat_properties_hint') },
          { label: t('stat_members'), value: counts.members, hint: t('stat_members_hint') },
          { label: t('stat_in_house'), value: counts.inHouse, hint: t('stat_in_house_hint') },
        ]}
      />

      <div className="
        mt-6 grid gap-6
        xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]
      "
      >
        <section aria-labelledby="overview-systems" className="min-w-0">
          <h2 id="overview-systems" className="mb-2 text-sm font-semibold">{t('systems')}</h2>
          <dl className="divide-y rounded-lg border bg-card text-sm">
            <Fact label={t('fact_storage')} tone={storage.active || storage.env ? (storage.active && storage.active.lastTestOk !== true ? 'warn' : 'ok') : 'danger'}>
              <Link href="/admin/settings/storage" className={linkClass}>{storageValue}</Link>
            </Fact>
            <Fact label={t('fact_redis')} tone={redis.ok ? 'ok' : 'danger'}>
              {redis.ok ? t('redis_ok', { latency: redis.latencyMs }) : t('redis_down')}
            </Fact>
            <Fact label={t('fact_workers')} tone={overview.workers === 0 ? 'danger' : overview.workers === null ? 'neutral' : 'ok'}>
              <span className="num">{overview.workers ?? '—'}</span>
            </Fact>
            <Fact label={t('fact_outbox')} tone={outbox.oldestDueSeconds !== null && outbox.oldestDueSeconds > LAG_WARN_SECONDS ? 'warn' : 'ok'}>
              {outbox.oldestDueSeconds === null ? t('outbox_idle') : t('outbox_due', { count: outbox.due, wait: duration(outbox.oldestDueSeconds) })}
            </Fact>
            <Fact label={t('fact_dead')} tone={overview.deadJobs > 0 ? 'warn' : 'ok'}>
              <Link
                href="/admin/queues?status=dead"
                className={cn(linkClass, `num`)}
              >
                {overview.deadJobs}
              </Link>
            </Fact>
            <Fact label={t('fact_keyring')} tone={overview.keyring ? 'ok' : 'danger'}>
              {overview.keyring ? t('set') : t('missing')}
            </Fact>
            <Fact label={t('fact_webhook')} tone={overview.clerkWebhook ? 'ok' : 'warn'}>
              {overview.clerkWebhook ? t('set') : t('missing')}
              {overview.lastMirrorAt && (
                <span className="ml-1 text-muted-foreground">
                  {t('last_mirror', { ago: ago(overview.lastMirrorAt) })}
                </span>
              )}
            </Fact>
          </dl>
        </section>

        <section aria-labelledby="overview-dates" className="min-w-0">
          <div className="
            mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5
          "
          >
            <h2 id="overview-dates" className="text-sm font-semibold">{t('dates')}</h2>
            <p className="text-xs text-muted-foreground">{t('dates_hint')}</p>
          </div>
          {overview.dates.length === 0
            ? (
                <p className="
                  rounded-lg border bg-card px-4 py-3 text-sm
                  text-muted-foreground
                "
                >
                  {t('dates_none')}
                </p>
              )
            : (
                <div className="overflow-x-auto rounded-lg border bg-card">
                  <table className="w-full min-w-lg text-sm">
                    <thead className="text-xs text-muted-foreground">
                      <tr className="text-left">
                        <th scope="col" className="px-3 py-2 font-medium">{t('col_property')}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t('col_business_date')}</th>
                        <th scope="col" className="px-3 py-2 font-medium">{t('col_today')}</th>
                        <th
                          scope="col"
                          className="px-3 py-2 text-right font-medium"
                        >
                          {t('col_drift')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.dates.map(date => (
                        <tr
                          key={`${date.orgId}/${date.slug}`}
                          className="border-t"
                        >
                          <th
                            scope="row"
                            className="px-3 py-1.5 text-left font-normal"
                          >
                            <span className="font-medium">{date.propertyName}</span>
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {date.orgName}
                            </span>
                          </th>
                          <td className="px-3 py-1.5 num">{formatAd(date.businessDate, locale)}</td>
                          <td className="px-3 py-1.5 num text-muted-foreground">{formatAd(date.today, locale)}</td>
                          <td className={cn('px-3 py-1.5 text-right font-medium', date.days > 0
                            ? `text-signal-warn`
                            : `text-signal-danger`)}
                          >
                            {date.days > 0 ? t('ahead', { count: date.days }) : t('behind', { count: -date.days })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
        </section>

        {(overview.channels.failing.length > 0 || overview.channels.waiting.length > 0) && (
          <section
            aria-labelledby="overview-channels"
            className="
              min-w-0
              xl:col-span-2
            "
          >
            <div className="
              mb-2 flex flex-wrap items-baseline justify-between gap-x-4
              gap-y-0.5
            "
            >
              <h2 id="overview-channels" className="text-sm font-semibold">{t('channels')}</h2>
              <p className="text-xs text-muted-foreground">{t('channels_hint')}</p>
            </div>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-lg text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_property')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_channel_problem')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_since')}</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...overview.channels.failing.map(f => ({ key: f.connectionId, place: f, problem: t('channel_failing', { provider: provider(f.provider) }), detail: f.lastError && REASONS.has(f.lastError) ? tChannels(`reason_${f.lastError as 'unavailable'}`) : f.lastError, since: f.since, danger: true })),
                    ...overview.channels.waiting.map(w => ({ key: w.id, place: w, problem: t('channel_waiting', { ota: w.otaName ?? '—', code: w.otaCode ?? '—' }), detail: null, since: w.since, danger: false })),
                  ].map(row => (
                    <tr key={row.key} className="border-t">
                      <th
                        scope="row"
                        className="px-3 py-1.5 text-left font-normal"
                      >
                        <span className="font-medium">{row.place.propertyName}</span>
                        <span className="block text-xs text-muted-foreground">{row.place.orgName}</span>
                      </th>
                      <td className="px-3 py-1.5">
                        <span className={row.danger
                          ? 'text-signal-danger'
                          : `text-signal-warn`}
                        >
                          {row.problem}
                        </span>
                        {row.detail && (
                          <span className="block text-xs text-muted-foreground">
                            {row.detail}
                          </span>
                        )}
                      </td>
                      <td className="
                        px-3 py-1.5 text-right num whitespace-nowrap
                        text-muted-foreground
                      "
                      >
                        {ago(row.since)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

function Fact(props: { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral'; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-3 py-2">
      <dt className="flex shrink-0 items-center gap-2 text-muted-foreground">
        <StatusDot tone={props.tone} />
        {props.label}
      </dt>
      <dd className="min-w-0 text-right wrap-break-word">{props.children}</dd>
    </div>
  );
}
