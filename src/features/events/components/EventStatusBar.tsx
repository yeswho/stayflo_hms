'use client';

import type { EventDetail } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { EVENT_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { CloseEventInput, SetEventStatusInput } from '../model';

type StatusSheet = 'hold' | 'cancelled' | 'lost' | 'close';

/**
 * An event's status and the moves open from it (Units 14.2–14.3, FR-27.1, FR-27.3): hold as tentative until
 * an option date (or extend it), confirm, put a hold back to enquiry, end it as cancelled (with its fee once
 * the free cancellation date has passed) or lost with a reason, and close it after its last day. Confirming
 * or going back are one press; a hold, an ending and closing ask in the side sheet.
 */
export function EventStatusBar(props: {
  property: PropertyRef;
  event: EventDetail;
  businessDate: string;
  currency: string;
  setStatus: PropertyAction | null;
  close: PropertyAction | null;
  /** May waive a late cancellation's fee (`event.discount`). */
  canWaive: boolean;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { event } = props;
  const [sheet, setSheet] = useState<StatusSheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [pending, start] = useTransition();
  const [pressed, setPressed] = useState<string | null>(null);
  const open = event.status === 'enquiry' || event.status === 'tentative' || event.status === 'confirmed';
  const call = (input: object) => props.setStatus!({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: event.id, version: event.version, ...input } });
  const refusal = (fieldErrors: Record<string, string[]> = {}, code: string) => {
    if (fieldErrors.venueId?.[0] === 'taken') {
      return fieldErrors.eventNo
        ? t('error_taken_by', { venue: fieldErrors.venue?.[0] ?? '', no: fieldErrors.eventNo[0] ?? '', name: fieldErrors.eventName?.[0] ?? '', date: fieldErrors.date?.[0] ? formatAd(fieldErrors.date[0], locale) : '' })
        : t('error_taken');
    }
    return code === 'VERSION_CONFLICT' ? t('error_version') : t('error_status');
  };
  const now = (key: string, input: object, message: string) => {
    setError(null);
    setPressed(key);
    start(async () => {
      const result = await call(input);
      if (result.ok) {
        setNotice(message);
        router.refresh();
      } else {
        setError(refusal(result.error.fieldErrors, result.error.code));
      }
    });
  };

  return (
    <section aria-labelledby="event-status" className="mb-8 space-y-2">
      <h2 id="event-status" className="sr-only">{t('status_title')}</h2>
      <div className="
        flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-card
        px-4 py-3
      "
      >
        <StatusBadge tone={EVENT_TONE[event.status]}>{t(`status_${event.status}`)}</StatusBadge>
        {event.status === 'tentative' && event.optionDate && (
          <span className={event.optionExpired
            ? `text-sm font-medium text-overdue`
            : `text-sm text-muted-foreground`}
          >
            {event.optionExpired ? t('option_expired_on', { date: formatAd(event.optionDate, locale) }) : t('option_until', { date: formatAd(event.optionDate, locale) })}
          </span>
        )}
        {event.statusReason && <span className="text-sm text-muted-foreground">{event.statusReason}</span>}
        {event.cancellation.waivedReason && (
          <span className="text-sm text-muted-foreground">
            {t('fee_waived', { reason: event.cancellation.waivedReason })}
          </span>
        )}
        {event.closedAt && <span className="text-sm text-muted-foreground">{t('closed_on', { date: formatAd(event.closedAt.slice(0, 10), locale) })}</span>}
        {event.status === 'confirmed' && event.lastDay > props.businessDate && (
          <span className="text-sm text-muted-foreground">
            {t('closes_after', { date: formatAd(event.lastDay, locale) })}
          </span>
        )}
        {open && props.setStatus && (
          <div className="ml-auto flex flex-wrap gap-2">
            {event.status === 'confirmed' && event.lastDay <= props.businessDate && props.close && (
              <Button size="sm" disabled={pending} onClick={() => setSheet('close')}>{t('close_event')}</Button>
            )}
            {event.status !== 'confirmed' && (
              <Button size="sm" pending={pending && pressed === 'confirm'} disabled={pending} onClick={() => now('confirm', { status: 'confirmed' }, t('notice_confirmed'))}>
                {t('confirm')}
              </Button>
            )}
            {event.status !== 'confirmed' && (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => setSheet('hold')}>
                {event.status === 'tentative' ? t('extend_option') : t('hold')}
              </Button>
            )}
            {event.status === 'tentative' && (
              <Button size="sm" variant="outline" pending={pending && pressed === 'enquiry'} disabled={pending} onClick={() => now('enquiry', { status: 'enquiry' }, t('notice_enquiry'))}>
                {t('back_to_enquiry')}
              </Button>
            )}
            {event.status !== 'confirmed' && (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => setSheet('lost')}>{t('mark_lost')}</Button>
            )}
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setSheet('cancelled')}>{t('cancel_event')}</Button>
          </div>
        )}
      </div>
      <p role="status" className={notice && !error ? 'text-sm' : 'sr-only'}>{error ? '' : notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {props.setStatus && (
        <Sheet open={sheet !== null} onOpenChange={isOpen => !isOpen && setSheet(null)}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            {sheet === 'close' && props.close && (
              <CloseForm
                event={event}
                call={input => props.close!({ ...props.property, idempotencyKey: crypto.randomUUID(), input })}
                onDone={(message) => {
                  setSheet(null);
                  setError(null);
                  setNotice(message);
                  router.refresh();
                }}
              />
            )}
            {sheet && sheet !== 'close' && (
              <StatusForm
                key={sheet}
                kind={sheet}
                event={event}
                businessDate={props.businessDate}
                currency={props.currency}
                canWaive={props.canWaive}
                call={call}
                onDone={(message) => {
                  setSheet(null);
                  setError(null);
                  setNotice(message);
                  router.refresh();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
}

function StatusForm(props: { kind: Exclude<StatusSheet, 'close'>; event: EventDetail; businessDate: string; currency: string; canWaive: boolean; call: (input: object) => ReturnType<PropertyAction>; onDone: (message: string) => void }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [optionDate, setOptionDate] = useState(() => props.event.optionDate && props.event.optionDate >= props.businessDate ? props.event.optionDate : addDays(props.businessDate, 3));
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [waiveReason, setWaiveReason] = useState('');
  const { cancellation } = props.event;
  const fee = toMinor(cancellation.feeNow, props.currency);
  const charging = props.kind === 'cancelled' && fee > 0n;
  const form = useActionForm(SetEventStatusInput, input => props.call(input), (result) => {
    const posted = (result.data as { cancelFee?: { totalMinor: string | null } | null }).cancelFee?.totalMinor;
    props.onDone(posted ? t('notice_cancelled_fee', { amount: formatMoney(BigInt(posted), props.currency, locale) }) : t(`notice_${props.kind}`));
  }, {
    detailKeys: ['businessDate'],
    explain: (field, why) => {
      if (field === 'optionDate') {
        return t(why === 'past' ? 'error_option_past' : 'error_option');
      }
      if (field === 'waiveFeeReason') {
        return t(why === 'forbidden' ? 'error_waive_forbidden' : 'error_waive_reason');
      }
      return field === 'reason' ? t('error_reason') : undefined;
    },
    summary: errors => (errors.status ? t('error_status') : errors.chargeCodes ? t('error_fee_code') : undefined),
  });
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit(props.kind === 'hold'
      ? { id: props.event.id, version: props.event.version, status: 'tentative', optionDate }
      : { id: props.event.id, version: props.event.version, status: props.kind, reason, waiveFeeReason: charging && waive ? waiveReason : null });
  };
  const err = form.fieldErrors;

  return (
    <form onSubmit={submit} noValidate className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t(`sheet_${props.kind}_title`, { no: props.event.eventNo })}</SheetTitle>
        <SheetDescription>{t(`sheet_${props.kind}_description`)}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 pb-5">
        {props.kind === 'hold'
          ? (
              <Field id="s-option" label={t('field_option')} hint={t('option_hint')} error={err.optionDate}>
                <Input id="s-option" type="date" className="w-44 num" autoFocus min={props.businessDate} value={optionDate} onChange={event => setOptionDate(event.target.value)} {...describedBy('s-option', err.optionDate, true)} />
              </Field>
            )
          : (
              <>
                {props.kind === 'cancelled' && (
                  <p className={cn('rounded-md border px-3 py-2 text-sm', charging && `
                    border-signal-warn/40 bg-signal-warn/10
                  `)}
                  >
                    {charging
                      ? t('cancel_fee_due', { amount: formatMoney(fee, props.currency, locale), date: cancellation.freeUntil ? formatAd(cancellation.freeUntil, locale) : '' })
                      : cancellation.freeUntil ? t('cancel_free_until', { date: formatAd(cancellation.freeUntil, locale) }) : t('cancel_free')}
                  </p>
                )}
                <Field id="s-reason" label={t('field_reason')} hint={t(`reason_hint_${props.kind}`)} error={err.reason}>
                  <textarea id="s-reason" className={textareaClass} autoFocus maxLength={500} value={reason} onChange={event => setReason(event.target.value)} {...describedBy('s-reason', err.reason, true)} />
                </Field>
                {charging && props.canWaive && (
                  <div className="space-y-3">
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4 accent-primary" checked={waive} onChange={event => setWaive(event.target.checked)} />
                      {t('waive_fee')}
                    </label>
                    {waive && (
                      <Field id="s-waive" label={t('field_waive_reason')} error={err.waiveFeeReason}>
                        <Input id="s-waive" maxLength={200} value={waiveReason} onChange={event => setWaiveReason(event.target.value)} {...describedBy('s-waive', err.waiveFeeReason)} />
                      </Field>
                    )}
                  </div>
                )}
              </>
            )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} variant={props.kind === 'hold' ? 'default' : 'destructive'}>
          {t(`sheet_${props.kind}_submit`)}
        </Button>
      </SheetFooter>
    </form>
  );
}

/**
 * Closing an event (Unit 14.3, FR-27.3): each day's actual headcount (starting from the guaranteed one) and
 * each meal's plates served (starting from the planned ones) are confirmed, then every charge posts to the
 * event's account at once, at the higher of guaranteed and actual. After that the event is fixed.
 */
function CloseForm(props: { event: EventDetail; call: (input: object) => ReturnType<PropertyAction>; onDone: (message: string) => void }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const days = props.event.fields.days;
  const [actual, setActual] = useState(() => days.map(d => String(d.actual ?? d.guaranteed)));
  const [served, setServed] = useState(() => days.map(d => d.meals.map(m => String(m.served ?? m.plates))));
  const form = useActionForm(CloseEventInput, input => props.call(input), () => props.onDone(t('notice_closed')), {
    detailKeys: ['lastDay'],
    explain: (field) => {
      if (/^days\.\d+\.actual$/.test(field) || /^meals\.\d+\.served$/.test(field)) {
        return t(field.startsWith('days') ? 'error_headcount' : 'error_plates');
      }
      return undefined;
    },
    summary: (errors) => {
      if (errors.chargeCodes) {
        return t('error_hall_code');
      }
      if (errors.days || errors.meals) {
        return t('error_version');
      }
      return errors.status ? t('error_status') : undefined;
    },
  });
  const whole = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit({
      id: props.event.id,
      version: props.event.version,
      days: days.map((d, i) => ({ date: d.date, actual: whole(actual[i]!) })),
      meals: days.flatMap((d, i) => d.meals.map((m, j) => ({ id: m.id, served: whole(served[i]![j]!) }))),
    });
  };
  const err = form.fieldErrors;
  let mealIndex = -1;

  return (
    <form onSubmit={submit} noValidate className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('sheet_close_title', { no: props.event.eventNo })}</SheetTitle>
        <SheetDescription>{t('sheet_close_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-5">
        {days.map((d, i) => (
          <fieldset key={d.date} className="space-y-3">
            <legend className="num text-sm font-semibold">{formatAd(d.date, locale)}</legend>
            <Field
              id={`c-day-${i}`}
              label={t('field_actual')}
              hint={t('close_guaranteed', { n: d.guaranteed })}
              error={err[`days.${i}.actual`]}
              className="w-40 space-y-1.5"
            >
              <Input
                id={`c-day-${i}`}
                className="text-right num"
                type="number"
                inputMode="numeric"
                min={0}
                max={10000}
                autoFocus={i === 0}
                value={actual[i]}
                onChange={event => setActual(actual.map((v, k) => (k === i ? event.target.value : v)))}
                {...describedBy(`c-day-${i}`, err[`days.${i}.actual`], true)}
              />
            </Field>
            {d.meals.map((m, j) => {
              mealIndex += 1;
              const id = `c-meal-${i}-${j}`;
              const path = `meals.${mealIndex}.served`;
              return (
                <Field
                  key={m.id}
                  id={id}
                  label={t('close_served', { name: m.name, time: m.time })}
                  hint={t('close_planned', { n: m.plates })}
                  error={err[path]}
                  className="space-y-1.5"
                >
                  <Input
                    id={id}
                    className="w-40 text-right num"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={10000}
                    value={served[i]![j]}
                    onChange={event => setServed(served.map((row, k) => (k === i ? row.map((v, l) => (l === j ? event.target.value : v)) : row)))}
                    {...describedBy(id, err[path], true)}
                  />
                </Field>
              );
            })}
          </fieldset>
        ))}
        <p className="text-sm text-muted-foreground">{t('close_hint')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{t('sheet_close_submit')}</Button>
      </SheetFooter>
    </form>
  );
}
