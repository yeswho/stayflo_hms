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
import { formatAd } from '@/utils/nepali-date';
import { SetEventStatusInput } from '../model';

type StatusSheet = 'hold' | 'cancelled' | 'lost';

/**
 * An event's status and the moves open from it (Unit 14.2, FR-27.1): hold as tentative until an option
 * date (or extend it), confirm, put a hold back to enquiry, or end it as cancelled or lost with a reason.
 * Confirming or going back are one press; a hold and an ending ask in the side sheet.
 */
export function EventStatusBar(props: { property: PropertyRef; event: EventDetail; businessDate: string; setStatus: PropertyAction | null }) {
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
        {open && props.setStatus && (
          <div className="ml-auto flex flex-wrap gap-2">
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
            {sheet && (
              <StatusForm
                key={sheet}
                kind={sheet}
                event={event}
                businessDate={props.businessDate}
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

function StatusForm(props: { kind: StatusSheet; event: EventDetail; businessDate: string; call: (input: object) => ReturnType<PropertyAction>; onDone: (message: string) => void }) {
  const t = useTranslations('Events');
  const [optionDate, setOptionDate] = useState(() => props.event.optionDate && props.event.optionDate >= props.businessDate ? props.event.optionDate : addDays(props.businessDate, 3));
  const [reason, setReason] = useState('');
  const form = useActionForm(SetEventStatusInput, input => props.call(input), () => props.onDone(t(`notice_${props.kind}`)), {
    detailKeys: ['businessDate'],
    explain: (field, why) => {
      if (field === 'optionDate') {
        return t(why === 'past' ? 'error_option_past' : 'error_option');
      }
      return field === 'reason' ? t('error_reason') : undefined;
    },
    summary: errors => (errors.status ? t('error_status') : undefined),
  });
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit(props.kind === 'hold'
      ? { id: props.event.id, version: props.event.version, status: 'tentative', optionDate }
      : { id: props.event.id, version: props.event.version, status: props.kind, reason });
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
              <Field id="s-reason" label={t('field_reason')} hint={t(`reason_hint_${props.kind}`)} error={err.reason}>
                <textarea id="s-reason" className={textareaClass} autoFocus maxLength={500} value={reason} onChange={event => setReason(event.target.value)} {...describedBy('s-reason', err.reason, true)} />
              </Field>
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
