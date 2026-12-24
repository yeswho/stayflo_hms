'use client';

import type { Meter } from '../billingModel';
import type { OrgDetail } from '../tenantModel';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { meterTone, SUBSCRIPTION_TONE } from '../billingModel';
import { SUBSCRIPTION_STATUSES, TRIAL_EXTENSION_MAX_DAYS } from '../tenantModel';

type Call = (call: { input: unknown }) => Promise<ActionResult<unknown>>;
export type SubscriptionCalls = { change: Call; extend: Call };
type Status = (typeof SUBSCRIPTION_STATUSES)[number];

const TEXT = { neutral: '', warn: 'text-signal-warn', danger: 'text-signal-danger', ok: 'text-signal-ok', info: 'text-signal-info' } as const;

/**
 * The group's subscription on /admin/organizations/[orgId] (FR-17.1, FR-17.2): plan, billing status, when the
 * trial or period ends, and usage against the plan. A superadmin changes the plan, status and end date, or
 * extends a trial, each in the side sheet.
 */
export function SubscriptionPanel(props: {
  orgId: string;
  orgName: string;
  subscription: OrgDetail['subscription'];
  usage: OrgDetail['usage'];
  plans: OrgDetail['plans'];
  today: string;
  actions: SubscriptionCalls | null;
}) {
  const t = useTranslations('AdminOrgs');
  const router = useRouter();
  const { subscription: sub, usage } = props;
  const [open, setOpen] = useState<'change' | 'extend' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const daysLeft = sub ? daysBetween(props.today, sub.periodEnd) : 0;
  const done = (message: string) => {
    setOpen(null);
    setNotice(message);
    router.refresh();
  };

  return (
    <section aria-labelledby="org-plan" className="mb-8">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="org-plan" className="text-sm font-medium">{t('plan_title')}</h2>
        {props.actions && (
          <div className="flex gap-2">
            {sub?.status === 'trialing' && (
              <Button type="button" size="sm" variant="outline" onClick={() => setOpen('extend')}>{t('extend_trial')}</Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setOpen('change')}>{sub ? t('change_plan') : t('set_plan')}</Button>
          </div>
        )}
      </div>

      {sub
        ? (
            <dl className="
              grid grid-cols-2 gap-px overflow-hidden rounded-lg border
              bg-border
              lg:grid-cols-5
            "
            >
              <Cell label={t('plan_label')}>
                <span className="font-medium">{sub.planName}</span>
                <span className="ml-2 num text-xs text-muted-foreground">{sub.planCode}</span>
              </Cell>
              <Cell label={t('plan_status')}>
                <StatusBadge tone={SUBSCRIPTION_TONE[sub.status]}>{t(`sub_${sub.status}`)}</StatusBadge>
              </Cell>
              <Cell label={sub.status === 'trialing' ? t('trial_ends') : t('period_ends')}>
                <span className="num">{sub.periodEnd}</span>
                <span className={cn('block text-xs', daysLeft < 0
                  ? `text-signal-danger`
                  : daysLeft <= 7 ? `text-signal-warn` : `text-muted-foreground`)}
                >
                  {daysLeft < 0 ? t('ended_ago', { count: -daysLeft }) : daysLeft === 0 ? t('ends_today') : t('days_left', { count: daysLeft })}
                </span>
              </Cell>
              <Cell label={t('usage_properties')}><Usage meter={usage.properties} /></Cell>
              <Cell label={t('usage_rooms')}><Usage meter={usage.rooms} /></Cell>
            </dl>
          )
        : (
            <p className="
              rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground
            "
            >
              {t('no_subscription')}
            </p>
          )}
      <p aria-live="polite" className={notice ? 'mt-2 text-sm' : 'sr-only'}>{notice}</p>

      {props.actions && (
        <>
          <ChangePlanSheet
            // A fresh form once the saved subscription changes
            key={sub ? `${sub.planCode}:${sub.status}:${sub.periodEnd}` : 'none'}
            open={open === 'change'}
            onOpenChange={value => setOpen(value ? 'change' : null)}
            {...props}
            call={props.actions.change}
            onDone={done}
          />
          {sub?.status === 'trialing' && (
            <ExtendTrialSheet
              key={sub.periodEnd}
              open={open === 'extend'}
              onOpenChange={value => setOpen(value ? 'extend' : null)}
              orgId={props.orgId}
              orgName={props.orgName}
              periodEnd={sub.periodEnd}
              today={props.today}
              call={props.actions.extend}
              onDone={done}
            />
          )}
        </>
      )}
    </section>
  );
}

function Cell(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-card px-4 py-3">
      <dt className="text-xs text-muted-foreground">{props.label}</dt>
      <dd className="mt-1 text-sm">{props.children}</dd>
    </div>
  );
}

function Usage(props: { meter: Meter }) {
  const t = useTranslations('AdminOrgs');
  const tone = meterTone(props.meter);
  return (
    <span className={cn('num font-medium', TEXT[tone])}>
      {props.meter.max === null ? t('used_unlimited', { used: props.meter.used }) : t('used_of', { used: props.meter.used, max: props.meter.max })}
    </span>
  );
}

/** One error message for a refused call, from the code and the field it names. */
function useFailure() {
  const t = useTranslations('AdminOrgs');
  return (result: Extract<ActionResult<unknown>, { ok: false }>) => {
    const fields = result.error.fieldErrors ?? {};
    if (result.error.code === 'FORBIDDEN') {
      return t('error_forbidden');
    }
    if (fields.periodEnd?.includes('past')) {
      return t('error_period_past');
    }
    if (fields.status) {
      return t('error_not_trialing');
    }
    if (result.error.code === 'VALIDATION_ERROR') {
      return t('error_plan_fields');
    }
    return result.error.code === 'CONFLICT' ? t('error_changed') : t('error_generic');
  };
}

function ChangePlanSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgName: string;
  subscription: OrgDetail['subscription'];
  usage: OrgDetail['usage'];
  plans: OrgDetail['plans'];
  today: string;
  call: Call;
  onDone: (message: string) => void;
}) {
  const t = useTranslations('AdminOrgs');
  const failure = useFailure();
  const sub = props.subscription;
  const [planCode, setPlanCode] = useState(sub?.planCode ?? props.plans[0]?.code ?? '');
  const [status, setStatus] = useState<Status>(sub?.status ?? 'active');
  const [periodEnd, setPeriodEnd] = useState(() => sub?.periodEnd ?? addDays(props.today, 30));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const chosen = props.plans.find(p => p.code === planCode);
  const over = chosen
    ? [
        chosen.maxProperties !== null && props.usage.properties.used > chosen.maxProperties
          ? t('over_properties', { used: props.usage.properties.used, max: chosen.maxProperties })
          : null,
        chosen.maxRooms !== null && props.usage.rooms.used > chosen.maxRooms
          ? t('over_rooms', { used: props.usage.rooms.used, max: chosen.maxRooms })
          : null,
      ].filter(Boolean)
    : [];
  const periodInPast = (status === 'trialing' || status === 'active') && periodEnd < props.today;
  const limits = (p: OrgDetail['plans'][number]) => t('plan_limits', {
    properties: p.maxProperties ?? t('unlimited'),
    rooms: p.maxRooms ?? t('unlimited'),
  });

  const submit = () => {
    setError(null);
    if (periodInPast) {
      setError(t('error_period_past'));
      return;
    }
    start(async () => {
      const result = await props.call({ input: { id: props.orgId, planCode, status, periodEnd } });
      if (result.ok) {
        props.onDone(t('plan_saved', { name: props.orgName }));
        return;
      }
      setError(failure(result));
    });
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent className="
        w-full gap-0
        sm:max-w-md
      "
      >
        <form
          noValidate
          className="flex min-h-full flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <SheetHeader className="px-5 pt-5">
            <SheetTitle>{t('change_plan_title', { name: props.orgName })}</SheetTitle>
            <SheetDescription>{t('change_plan_description')}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-4 px-5 py-4">
            <Field id="sub-plan" label={t('plan_label')} required>
              <select id="sub-plan" className={selectClass} value={planCode} onChange={event => setPlanCode(event.target.value)}>
                {props.plans.map(p => (
                  <option key={p.code} value={p.code}>{`${p.name} · ${limits(p)}`}</option>
                ))}
              </select>
            </Field>
            {over.length > 0 && (
              <p
                role="note"
                className="
                  rounded-md border border-signal-warn/40 bg-signal-warn/10 px-3
                  py-2 text-sm
                "
              >
                {over.join(' ')}
                {' '}
                <span className="text-muted-foreground">{t('over_note')}</span>
              </p>
            )}
            <Field id="sub-status" label={t('plan_status')} required>
              <select id="sub-status" className={selectClass} value={status} onChange={event => setStatus(event.target.value as Status)}>
                {SUBSCRIPTION_STATUSES.map(s => <option key={s} value={s}>{t(`sub_${s}`)}</option>)}
              </select>
            </Field>
            <Field
              id="sub-end"
              label={status === 'trialing' ? t('trial_ends') : t('period_ends')}
              hint={t('period_end_hint')}
              error={periodInPast ? t('error_period_past') : undefined}
              required
            >
              <Input
                id="sub-end"
                type="date"
                className="num"
                value={periodEnd}
                onChange={event => setPeriodEnd(event.target.value)}
                {...describedBy('sub-end', periodInPast ? t('error_period_past') : undefined, true)}
              />
            </Field>
            {error && !periodInPast && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >
                {error}
              </p>
            )}
          </div>
          <SheetFooter className="border-t px-5 py-4">
            <Button type="submit" pending={pending} disabled={!planCode || !periodEnd}>{t('save_plan')}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function ExtendTrialSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgName: string;
  periodEnd: string;
  today: string;
  call: Call;
  onDone: (message: string) => void;
}) {
  const t = useTranslations('AdminOrgs');
  const failure = useFailure();
  const [days, setDays] = useState('14');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const n = Number.parseInt(days, 10);
  const valid = /^\d+$/.test(days) && n >= 1 && n <= TRIAL_EXTENSION_MAX_DAYS;
  // Same rule as the server: from the current end, or from today if the trial already ended
  const newEnd = valid ? addDays(props.periodEnd > props.today ? props.periodEnd : props.today, n) : null;
  const fieldError = days !== '' && !valid ? t('error_days', { max: TRIAL_EXTENSION_MAX_DAYS }) : undefined;

  const submit = () => {
    setError(null);
    if (!valid) {
      setError(t('error_days', { max: TRIAL_EXTENSION_MAX_DAYS }));
      return;
    }
    start(async () => {
      const result = await props.call({ input: { id: props.orgId, days: n } });
      if (result.ok) {
        const data = result.data as { periodEnd: string };
        props.onDone(t('trial_extended', { name: props.orgName, date: data.periodEnd }));
        return;
      }
      setError(failure(result));
    });
  };

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent className="
        w-full gap-0
        sm:max-w-md
      "
      >
        <form
          noValidate
          className="flex min-h-full flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <SheetHeader className="px-5 pt-5">
            <SheetTitle>{t('extend_trial_title', { name: props.orgName })}</SheetTitle>
            <SheetDescription>{t('extend_trial_description', { date: props.periodEnd })}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-1 flex-col gap-4 px-5 py-4">
            <Field id="trial-days" label={t('days_label')} hint={t('days_hint', { max: TRIAL_EXTENSION_MAX_DAYS })} error={fieldError} required>
              <Input
                id="trial-days"
                inputMode="numeric"
                className="w-28 num"
                value={days}
                onChange={event => setDays(event.target.value.trim())}
                {...describedBy('trial-days', fieldError, true)}
              />
            </Field>
            <p className="text-sm">
              <span className="text-muted-foreground">{t('new_end')}</span>
              {' '}
              <span className="num font-medium">{newEnd ?? '—'}</span>
            </p>
            {error && !fieldError && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >
                {error}
              </p>
            )}
          </div>
          <SheetFooter className="border-t px-5 py-4">
            <Button type="submit" pending={pending} disabled={!valid}>{t('extend_submit')}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
