import type { BillingView, Meter, PlanView } from '../billingModel';
import type { BillingAction } from './StripeBilling';
import { useLocale, useTranslations } from 'next-intl';
import { DualDate } from '@/components/DualDate';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';
import { meterTone, SUBSCRIPTION_TONE } from '../billingModel';
import { StripeManage, StripeSubscribe } from './StripeBilling';

const TEXT = { neutral: '', warn: 'text-signal-warn', danger: 'text-signal-danger', ok: 'text-signal-ok', info: 'text-signal-info' } as const;
const FILL = { neutral: 'bg-foreground/70', warn: 'bg-signal-warn', danger: 'bg-signal-danger', ok: 'bg-signal-ok', info: 'bg-signal-info' } as const;

/**
 * /dashboard/billing (FR-16.3): the group's plan and where its trial or paid period stands, what it uses of
 * the plan's limits, the plans to compare, and how to pay or change plan. In Nepal StayFlo changes plans;
 * abroad the group subscribes on Stripe (Unit 12.4), and `checkout` says how it came back from there.
 */
export function BillingOverview(props: {
  billing: BillingView;
  actions?: { checkout: BillingAction; portal: BillingAction } | null;
  checkout?: 'success' | 'cancelled' | null;
}) {
  const t = useTranslations('BillingPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { billing } = props;
  const sub = billing.subscription;
  const current = billing.plans.find(p => p.code === sub?.planCode) ?? null;
  const price = (p: PlanView) => formatMoney(BigInt(p.priceMinor), p.currency, locale);
  // Counts in the locale's digits, like the prices (Devanagari in ne)
  const figure = (n: number) => (locale === 'ne' ? toDevanagariDigits(n.toLocaleString('en-US')) : n.toLocaleString('en-US'));
  const limit = (max: number | null) => (max === null ? t('unlimited') : figure(max));
  const date = (value: string) => <DualDate date={value} calendar={billing.fiscalCalendar} />;

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="billing-plan"
        className="rounded-lg border bg-card"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 p-4">
          <div className="min-w-0">
            <h2
              id="billing-plan"
              className="
                flex flex-wrap items-center gap-2 text-base font-medium
              "
            >
              {current ? t('plan_name', { plan: current.name }) : t('no_plan')}
              {sub && <StatusBadge tone={SUBSCRIPTION_TONE[sub.status]}>{t(`status_${sub.status}`)}</StatusBadge>}
            </h2>
            {sub && (
              <p className="mt-1 text-sm text-muted-foreground">
                {t.rich(`period_${sub.status}`, {
                  date: () => date(sub.periodEnd),
                  days: Math.max(daysBetween(billing.today, sub.periodEnd), 0),
                  count: figure(Math.max(daysBetween(billing.today, sub.periodEnd), 0)),
                })}
              </p>
            )}
          </div>
          {current && (
            <p className="text-right">
              <span className="num text-base font-medium">{price(current)}</span>
              <span className="block text-xs text-muted-foreground">{t('per_month')}</span>
            </p>
          )}
        </div>
        <dl className="
          grid border-t
          sm:grid-cols-2
        "
        >
          <Usage label={t('usage_properties')} meter={billing.usage.properties} figure={figure} t={t} />
          <Usage
            label={t('usage_rooms')}
            meter={billing.usage.rooms}
            figure={figure}
            t={t}
            className="
              border-t
              sm:border-t-0 sm:border-l
            "
          />
        </dl>
      </section>

      <section aria-labelledby="billing-plans">
        <h2 id="billing-plans" className="mb-2 text-sm font-medium">{t('plans_title')}</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-lg text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="text-left">
                <th scope="col" className="px-4 py-2 font-medium">{t('col_plan')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_properties')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_rooms')}</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_price')}</th>
              </tr>
            </thead>
            <tbody>
              {billing.plans.map(p => (
                <tr key={p.code} className="border-t" aria-current={p.code === current?.code ? 'true' : undefined}>
                  <th scope="row" className="px-4 py-2.5 text-left font-medium">
                    <span className="flex items-center gap-2">
                      {p.name}
                      {p.code === current?.code && <StatusBadge tone="neutral">{t('current')}</StatusBadge>}
                    </span>
                  </th>
                  <td className="px-4 py-2.5 text-right num">{limit(p.maxProperties)}</td>
                  <td className="px-4 py-2.5 text-right num">{limit(p.maxRooms)}</td>
                  <td className="px-4 py-2.5 text-right num">{price(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t('limits_note')}</p>
      </section>

      <section aria-labelledby="billing-pay" className="max-w-prose">
        <h2 id="billing-pay" className="mb-2 text-sm font-medium">{t('pay_title')}</h2>
        {props.checkout && (
          <p role="status" className="mb-3 rounded-md border px-3 py-2 text-sm">
            {t(props.checkout === 'success' ? 'stripe_back_success' : 'stripe_back_cancelled')}
          </p>
        )}
        {billing.upgrade.kind === 'stripe'
          ? billing.upgrade.subscribed
            ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t('stripe_subscribed', { currency: current?.currency ?? '', email: billing.upgrade.email })}
                  </p>
                  {props.actions && <StripeManage portal={props.actions.portal} />}
                </>
              )
            : (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t(sub?.status === 'trialing' ? 'stripe_intro_trial' : 'stripe_intro', { currency: billing.plans[0]?.currency ?? '' })}
                  </p>
                  {props.actions && <StripeSubscribe plans={billing.plans} current={sub?.planCode ?? null} checkout={props.actions.checkout} />}
                </>
              )
          : billing.upgrade.kind === 'contact'
            ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    {t('pay_manual', { methods: billing.upgrade.methods.map(m => t(`method_${m}`)).join(t('method_joiner')) })}
                  </p>
                  <Button asChild variant="outline" size="sm" className="mt-3">
                    <a href={`mailto:${billing.upgrade.email}?subject=${encodeURIComponent(t('mail_subject', { org: billing.orgName }))}`}>
                      {t('pay_email', { email: billing.upgrade.email })}
                    </a>
                  </Button>
                </>
              )
            : null}
      </section>
    </div>
  );
}

function Usage(props: {
  label: string;
  meter: Meter;
  figure: (n: number) => string;
  t: ReturnType<typeof useTranslations<'BillingPage'>>;
  className?: string;
}) {
  const { meter, t } = props;
  const tone = meterTone(meter);
  const share = meter.max === null ? 0 : Math.min(meter.used / meter.max, 1);
  return (
    <div className={cn('px-4 py-3', props.className)}>
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="mt-1">
        <span className={cn('num text-sm font-medium', TEXT[tone])}>
          {meter.max === null ? t('used_unlimited', { used: props.figure(meter.used) }) : t('used_of', { used: props.figure(meter.used), max: props.figure(meter.max) })}
        </span>
        {meter.max !== null && (
          <span
            role="meter"
            aria-label={props.label}
            aria-valuemin={0}
            aria-valuemax={meter.max}
            aria-valuenow={meter.used}
            className="mt-2 block h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <span className={cn('block h-full rounded-full', FILL[tone])} style={{ width: `${share * 100}%` }} />
          </span>
        )}
        {tone !== 'neutral' && (
          <span className={cn('mt-1 block text-xs', TEXT[tone])}>
            {t(tone === 'danger' ? 'over_limit' : 'at_limit')}
          </span>
        )}
      </dd>
    </div>
  );
}
