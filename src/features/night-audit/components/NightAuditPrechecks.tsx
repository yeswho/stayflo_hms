'use client';

import type { NightAuditView } from '../queries';
import type { PrecheckName } from '../service/prechecks';
import type { ActionCall, ActionResult } from '@/server/action';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { DualDate } from '@/components/DualDate';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { formatMoney } from '@/utils/money';
import { formatAd, formatInstant, toDevanagariDigits } from '@/utils/nepali-date';
import { NightAuditReport } from './NightAuditReport';
import { NightAuditRun } from './NightAuditRun';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Props = {
  data: NightAuditView;
  currency: string;
  calendar: FiscalCalendar;
  timezone: string;
  property: { propertySlug: string; propertyId: string };
  /** null without night_audit.run: the checks are shown read-only, with no start or retry. */
  acknowledge: PropertyAction | null;
  start: PropertyAction | null;
  retry: PropertyAction | null;
  /** The night audit report's download and remake; null without reports.read. */
  report: { download: PropertyAction; remake: PropertyAction } | null;
};
/** One row of a check, as shown: where to resolve it, what it is, and the figures. */
type Row = { id: string; href: string; title: string; detail: string; figure: string | null; acknowledged: NightAuditView['checks']['arrival'][number]['acknowledged'] };

const CHECKS: readonly PrecheckName[] = ['arrival', 'departure', 'house_folio', 'payment_intent', 'kitchen_order', 'expense_waiting', 'cash_count'];

/**
 * Night audit pre-checks (FR-14.1, Unit 4.9): what is still open on the business date. Each item links to
 * where it is resolved (the reservation, the house account); or it is acknowledged here, leaving it to
 * the audit. Resolved items drop off the list; acknowledged ones stay, marked with who and when.
 */
export function NightAuditPrechecks(props: Props) {
  const t = useTranslations('NightAudit');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { checks, dayStatus, outstanding } = props.data;
  const base = `/dashboard/${props.property.propertySlug}`;
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const time = (iso: string) => formatInstant(iso, locale, props.timezone, 'time');
  const canAcknowledge = Boolean(props.acknowledge) && dayStatus === 'open';
  // The business date against the property's calendar: ahead means it can't be closed yet; behind means catching up
  const ahead = props.data.businessDate > props.data.calendarDate;
  const behind = daysBetween(props.data.businessDate, props.data.calendarDate);
  const providerName = (provider: string) => ({ khalti: 'Khalti', fonepay: 'Fonepay', stripe: 'Stripe', razorpay: 'Razorpay' } as Record<string, string>)[provider] ?? provider;

  const rows: Record<PrecheckName, Row[]> = {
    arrival: checks.arrival.map(a => ({
      id: a.id,
      href: `${base}/reservations/${a.id}`,
      title: a.confirmationNo,
      detail: `${a.guest} · ${a.roomType}`,
      figure: a.arrival < props.data.businessDate ? t('due_since', { date: formatAd(a.arrival, locale) }) : null,
      acknowledged: a.acknowledged,
    })),
    departure: checks.departure.map(d => ({
      id: d.id,
      href: `${base}/reservations/${d.id}`,
      title: d.confirmationNo,
      detail: d.room ? `${d.guest} · ${t('room', { number: d.room })}` : d.guest,
      figure: d.balanceMinor === '0' ? null : money(d.balanceMinor),
      acknowledged: d.acknowledged,
    })),
    house_folio: checks.house_folio.map(f => ({
      id: f.id,
      href: `${base}/house-accounts/${f.id}`,
      title: f.payee,
      detail: t('house_account'),
      figure: money(f.balanceMinor),
      acknowledged: f.acknowledged,
    })),
    payment_intent: checks.payment_intent.map(i => ({
      id: i.id,
      href: i.reservationId ? `${base}/reservations/${i.reservationId}` : `${base}/house-accounts/${i.folioId}`,
      title: i.confirmationNo ?? i.payee,
      detail: t('intent_detail', { provider: providerName(i.provider), time: time(i.createdAt) }),
      figure: money(i.amountMinor),
      acknowledged: i.acknowledged,
    })),
    kitchen_order: checks.kitchen_order.map(k => ({
      id: k.id,
      href: `${base}/kitchen`,
      title: t('kot', { no: locale === 'ne' ? toDevanagariDigits(String(k.kotNo)) : String(k.kotNo) }),
      detail: `${k.guest} · ${t('room', { number: k.room })}`,
      figure: t(`kitchen_status_${k.status}`),
      acknowledged: k.acknowledged,
    })),
    expense_waiting: checks.expense_waiting.map(e => ({
      id: e.id,
      href: `${base}/expenses`,
      title: e.description ?? e.payee ?? e.category,
      detail: [e.description ? e.category : null, e.description ? e.payee : e.payee ? e.category : null, formatAd(e.businessDate, locale)].filter(Boolean).join(' · '),
      figure: money(e.totalMinor),
      acknowledged: e.acknowledged,
    })),
    cash_count: checks.cash_count.map(c => ({
      id: c.id,
      href: `${base}/cash`,
      title: t('cash_count_item'),
      detail: formatAd(c.businessDate, locale),
      figure: null,
      acknowledged: c.acknowledged,
    })),
  };

  const start = () => {
    if (!props.start) {
      return;
    }
    const send = props.start;
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await send({ ...props.property, input: {}, idempotencyKey: crypto.randomUUID() });
      setConfirming(false);
      if (!result.ok) {
        setError(result.error.fieldErrors?.prechecks
          ? t('error_prechecks')
          : result.error.fieldErrors?.businessDate?.[0] === 'future'
            ? t('error_future', { today: formatAd(result.error.fieldErrors.businessDate[1] ?? props.data.calendarDate, locale) })
            : result.error.fieldErrors?.businessDate ? t('error_started') : result.error.code === 'FORBIDDEN' ? t('error_forbidden_run') : t('error_generic'));
      }
      router.refresh();
    });
  };
  const run = props.data.run;
  const lastRun = run && run.businessDate < props.data.businessDate && run.status === 'succeeded' ? run : null;

  const acknowledge = (check: PrecheckName, itemIds: string[]) => {
    if (!props.acknowledge || itemIds.length === 0) {
      return;
    }
    const send = props.acknowledge;
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await send({ ...props.property, input: { check, itemIds, note: null }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        setNotice(t('acknowledged_notice', { count: itemIds.length }));
      } else {
        setError(result.error.fieldErrors?.itemIds?.[0] === 'stale'
          ? t('error_stale')
          : result.error.fieldErrors?.businessDate ? t('error_not_open') : result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic'));
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <div className="
        flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 border-b
        pb-4
      "
      >
        <p className="text-sm">
          <span className="text-muted-foreground">{t('business_date')}</span>
          <span className="ml-2 font-medium"><DualDate date={props.data.businessDate} calendar={props.calendar} /></span>
          {dayStatus !== 'open' && <span className="ml-3 text-muted-foreground">{dayStatus === 'auditing' ? t('status_auditing') : t('status_closed')}</span>}
        </p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p
            role="status"
            className={outstanding > 0
              ? 'text-sm font-medium'
              : `text-sm text-muted-foreground`}
          >
            {outstanding > 0 ? t('outstanding', { count: outstanding }) : t('all_clear')}
          </p>
          {props.start && dayStatus === 'open' && !ahead && (
            <Button type="button" pending={busy} disabled={outstanding > 0 || confirming} onClick={() => setConfirming(true)}>{t('start')}</Button>
          )}
        </div>
      </div>
      {ahead && dayStatus === 'open' && (
        <div
          role="note"
          className="
            rounded-md border border-signal-warn/40 bg-signal-warn/10 px-4 py-3
            text-sm
          "
        >
          <p className="font-medium">
            {t('future_title', { date: formatAd(props.data.businessDate, locale), today: formatAd(props.data.calendarDate, locale) })}
          </p>
          <p className="mt-0.5 max-w-prose text-muted-foreground">{t('future_body')}</p>
        </div>
      )}
      {behind > 1 && dayStatus === 'open' && (
        <p role="note" className="text-sm text-muted-foreground">{t('behind', { count: behind })}</p>
      )}
      {lastRun?.finishedAt && (
        <p className="text-sm text-muted-foreground">
          {t('last_run', { date: formatAd(lastRun.businessDate, locale), time: time(lastRun.finishedAt) })}
        </p>
      )}
      {lastRun && props.report && (
        <NightAuditReport businessDate={lastRun.businessDate} report={lastRun.report} money={lastRun.money} currency={props.currency} property={props.property} actions={props.report} />
      )}
      {confirming && props.start && dayStatus === 'open' && !ahead && (
        // Closing the day can't be undone: one deliberate second step, inline rather than a modal
        <div className="
          flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-card
          px-4 py-3 text-sm
        "
        >
          <p className="max-w-prose flex-1">{t('start_confirm', { date: formatAd(props.data.businessDate, locale) })}</p>
          <div className="flex gap-2">
            <Button type="button" autoFocus pending={busy} onClick={start}>{t('start_confirm_button')}</Button>
            <Button type="button" variant="ghost" pending={busy} onClick={() => setConfirming(false)}>{t('cancel')}</Button>
          </div>
        </div>
      )}
      <p aria-live="polite" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {run && run.businessDate === props.data.businessDate && (
        <NightAuditRun run={run} currency={props.currency} timezone={props.timezone} property={props.property} retry={props.retry} />
      )}

      {CHECKS.map((check) => {
        const open = rows[check].filter(row => !row.acknowledged);
        return (
          <section
            key={check}
            aria-labelledby={`check-${check}`}
            className="space-y-2"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`check-${check}`} className="text-base font-semibold">
                {t(`${check}_title`)}
                <span className="
                  ml-2 num text-sm font-normal text-muted-foreground
                "
                >
                  {locale === 'ne' ? toDevanagariDigits(String(rows[check].length)) : rows[check].length}
                </span>
              </h2>
              {canAcknowledge && open.length > 1 && (
                <Button type="button" size="sm" variant="outline" pending={busy} onClick={() => acknowledge(check, open.map(row => row.id))}>
                  {t('acknowledge_all', { count: open.length })}
                </Button>
              )}
            </div>
            <p className="max-w-prose text-sm text-muted-foreground">{t(`${check}_hint`)}</p>
            {rows[check].length === 0
              ? (
                  <p className="
                    rounded-md border bg-card px-4 py-3 text-sm
                    text-muted-foreground
                  "
                  >
                    {t(`${check}_empty`)}
                  </p>
                )
              : (
                  <ul className="divide-y rounded-md border bg-card text-sm">
                    {rows[check].map(row => (
                      <li
                        key={row.id}
                        className="
                          flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2
                        "
                      >
                        <div className="min-w-0 flex-1">
                          <Link
                            href={row.href}
                            className="
                              num font-medium underline-offset-4
                              hover:underline
                              focus-visible:outline-2
                              focus-visible:outline-offset-2
                              focus-visible:outline-ring
                            "
                          >
                            {row.title}
                          </Link>
                          <span className="block truncate text-muted-foreground">{row.detail}</span>
                        </div>
                        {row.figure && <span className="num whitespace-nowrap">{row.figure}</span>}
                        <div className="
                          flex w-full justify-end
                          sm:w-56
                        "
                        >
                          {row.acknowledged
                            ? (
                                <span className="text-xs text-muted-foreground">
                                  {row.acknowledged.by === 'system'
                                    ? t('acknowledged_by_schedule', { time: time(row.acknowledged.at) })
                                    : t('acknowledged_by', { name: row.acknowledged.by, time: time(row.acknowledged.at) })}
                                </span>
                              )
                            : canAcknowledge && (
                              <Button type="button" size="sm" variant="ghost" pending={busy} aria-label={t('acknowledge_aria', { item: row.title })} onClick={() => acknowledge(check, [row.id])}>
                                {t('acknowledge')}
                              </Button>
                            )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
          </section>
        );
      })}
    </div>
  );
}
