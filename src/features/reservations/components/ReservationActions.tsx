'use client';

import type { RoomTools } from './RoomForm';
import type { BookingChoices, ModificationPreview, PropertyAction, PropertyRef, ReservationDetail } from './types';
import type { ExplainField } from '@/components/form/useActionForm';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { CancelReservationInput, ChangeDepartureInput, GUARANTEES, MAX_STAY_NIGHTS, ModifyReservationInput, NoShowInput } from '../model';
import { PriceChange } from './PriceChange';
import { RoomForm } from './RoomForm';

type Reservation = NonNullable<ReservationDetail>;
type Mode = 'modify' | 'cancel' | 'no_show' | 'room' | 'departure' | null;

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * Room, modify, cancel and no-show for a reservation (FR-6.3–6.5, FR-7.2), and a new departure for a guest
 * in the house (FR-8.5), each in a side sheet. Every call
 * carries the version the page was loaded with; a stale one says so and offers a reload.
 */
export function ReservationActions(props: {
  reservation: Reservation;
  property: PropertyRef;
  businessDate: string;
  choices: BookingChoices;
  can: { modify: boolean; cancel: boolean; noShow: boolean; override: boolean };
  actions: {
    modify: PropertyAction;
    cancel: PropertyAction;
    noShow: PropertyAction;
    changeDeparture: PropertyAction;
    preview: (propertySlug: string, input: unknown) => Promise<ModificationPreview | null>;
  };
  /** Room assignment (Unit 2.4), when the user has `room.assign`. */
  rooms?: RoomTools;
}) {
  const t = useTranslations('ReservationActions');
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const r = props.reservation;
  const canNoShow = props.can.noShow && r.arrival <= props.businessDate;
  const canMoveDeparture = r.status === 'checked_in' && props.can.modify;
  const open = (next: Mode) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setMode(next);
  };
  const done = (message: string) => {
    setMode(null);
    setNotice(message);
    router.refresh();
  };

  return (
    <>
      <p role="status" className={notice ? 'mb-4 text-sm' : 'sr-only'}>{notice}</p>
      {(r.status === 'confirmed' || r.status === 'checked_in') && (props.rooms || canMoveDeparture || (r.status === 'confirmed' && (props.can.modify || props.can.cancel || canNoShow))) && (
        <div className="mb-6 flex flex-wrap gap-2">
          {props.rooms && (
            <Button type="button" variant="outline" size="sm" onClick={() => open('room')}>
              {r.rooms.length > 0 ? t('change_room') : t('assign_room')}
            </Button>
          )}
          {canMoveDeparture && <Button type="button" variant="outline" size="sm" onClick={() => open('departure')}>{t('change_departure')}</Button>}
          {r.status === 'confirmed' && props.can.modify && <Button type="button" variant="outline" size="sm" onClick={() => open('modify')}>{t('modify')}</Button>}
          {r.status === 'confirmed' && canNoShow && <Button type="button" variant="outline" size="sm" onClick={() => open('no_show')}>{t('no_show')}</Button>}
          {r.status === 'confirmed' && props.can.cancel && <Button type="button" variant="outline" size="sm" onClick={() => open('cancel')}>{t('cancel')}</Button>}
        </div>
      )}
      <Sheet open={mode !== null} onOpenChange={value => !value && setMode(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {mode === 'modify' && (
            <ModifyForm {...props} submissionKey={key} onDone={() => done(t('modified'))} />
          )}
          {mode === 'cancel' && (
            <EndForm {...props} kind="cancel" submissionKey={key} onDone={() => done(t('cancelled'))} onClose={() => setMode(null)} />
          )}
          {mode === 'room' && props.rooms && (
            <RoomForm reservation={r} property={props.property} rooms={props.rooms} submissionKey={key} onDone={done} />
          )}
          {mode === 'departure' && (
            <DepartureForm {...props} submissionKey={key} onDone={done} />
          )}
          {mode === 'no_show' && (
            <EndForm {...props} kind="no_show" submissionKey={key} onDone={() => done(t('marked_no_show'))} onClose={() => setMode(null)} />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

function useMessages() {
  const t = useTranslations('ReservationActions');
  const explain: ExplainField = (field, reason) => {
    if (reason === 'sold_out') {
      return t('error_sold_out');
    }
    if (reason === 'restricted' || reason === 'unavailable') {
      return t('error_restricted');
    }
    if (reason === 'past' || reason === 'passed') {
      return t('error_past');
    }
    if (reason === 'forbidden') {
      return t('error_forbidden');
    }
    if (field === 'override.amount') {
      return t('error_override_amount');
    }
    if (field === 'override.reason' || field === 'reason') {
      return t('error_reason');
    }
    return undefined;
  };
  const summary = (errors: Record<string, string[]>) => (errors.version
    ? t('error_version')
    : errors.roomTypeId?.[0] === 'sold_out'
      ? t('error_sold_out')
      : errors.ratePlanId ? t('error_restricted') : errors.status ? t('error_status') : undefined);
  return { explain, summary, detailKeys: ['version', 'nights', 'reasons', 'date', 'status'] as const };
}

function ModifyForm(props: Parameters<typeof ReservationActions>[0] & { submissionKey: string; onDone: () => void }) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const [values, setValues] = useState({
    arrival: r.arrival,
    departure: r.departure,
    adults: String(r.adults),
    children: String(r.children),
    roomTypeId: r.roomTypeId,
    ratePlanId: r.ratePlanId,
    guarantee: r.guarantee as string,
    specialRequests: r.specialRequests ?? '',
  });
  const [override, setOverride] = useState<{ amount: string; reason: string } | null>(null);
  const [preview, setPreview] = useState<ModificationPreview | null>(null);
  const [reviewing, startReview] = useTransition();
  const messages = useMessages();
  const input = () => ({
    id: r.id,
    version: r.version,
    ...values,
    adults: Number.parseInt(values.adults, 10),
    children: Number.parseInt(values.children, 10),
    override,
  });
  const form = useActionForm(
    ModifyReservationInput,
    data => props.actions.modify({ ...props.property, input: data, idempotencyKey: props.submissionKey }),
    props.onDone,
    messages,
  );
  const err = form.fieldErrors;
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setPreview(null);
    setValues(v => ({ ...v, [field]: event.target.value }));
  };
  const guarantees: Record<(typeof GUARANTEES)[number], string> = {
    none: t('guarantee_none'),
    card: t('guarantee_card'),
    deposit: t('guarantee_deposit'),
    company: t('guarantee_company'),
  };
  const reviewMessage = preview && !preview.ok
    ? (preview.code === 'VERSION_CONFLICT'
        ? t('error_version')
        : preview.code === 'NO_AVAILABILITY'
          ? t('error_sold_out_nights', { nights: (preview.fieldErrors.nights ?? []).map(n => formatAd(n, locale)).join(', ') })
          : preview.fieldErrors.ratePlanId ? t('error_restricted') : preview.fieldErrors.arrival ? t('error_past') : t('error_review'))
    : null;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(input());
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('modify_title', { number: r.confirmationNo })}</SheetTitle>
        <SheetDescription>{t('modify_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        <div className="grid grid-cols-2 gap-3">
          <Field id="m-arrival" label={t('arrival')} error={err.arrival}>
            <Input id="m-arrival" type="date" className="num" min={props.businessDate} value={values.arrival} onChange={set('arrival')} {...describedBy('m-arrival', err.arrival)} />
          </Field>
          <Field id="m-departure" label={t('departure')} error={err.departure}>
            <Input id="m-departure" type="date" className="num" min={values.arrival} value={values.departure} onChange={set('departure')} {...describedBy('m-departure', err.departure)} />
          </Field>
          <Field id="m-adults" label={t('adults')} error={err.adults}>
            <Input
              id="m-adults"
              type="number"
              inputMode="numeric"
              min={1}
              max={20}
              className="num"
              value={values.adults}
              onChange={set('adults')}
              {...describedBy('m-adults', err.adults)}
            />
          </Field>
          <Field id="m-children" label={t('children')} error={err.children}>
            <Input
              id="m-children"
              type="number"
              inputMode="numeric"
              min={0}
              max={20}
              className="num"
              value={values.children}
              onChange={set('children')}
              {...describedBy('m-children', err.children)}
            />
          </Field>
        </div>
        <Field id="m-type" label={t('room_type')} error={err.roomTypeId}>
          <select id="m-type" className={selectClass} value={values.roomTypeId} onChange={set('roomTypeId')}>
            {props.choices.roomTypes.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
          </select>
        </Field>
        <Field id="m-plan" label={t('rate_plan')} error={err.ratePlanId}>
          <select id="m-plan" className={selectClass} value={values.ratePlanId} onChange={set('ratePlanId')}>
            {props.choices.ratePlans.map(plan => <option key={plan.id} value={plan.id}>{`${plan.code} · ${plan.name}`}</option>)}
          </select>
        </Field>
        <Field id="m-guarantee" label={t('guarantee')} error={err.guarantee}>
          <select id="m-guarantee" className={selectClass} value={values.guarantee} onChange={set('guarantee')}>
            {GUARANTEES.map(g => <option key={g} value={g}>{guarantees[g]}</option>)}
          </select>
        </Field>
        <Field id="m-requests" label={t('special_requests')} error={err.specialRequests}>
          <textarea id="m-requests" className={textareaClass} value={values.specialRequests} onChange={set('specialRequests')} {...describedBy('m-requests', err.specialRequests)} />
        </Field>
        {props.can.override && (
          <fieldset className="space-y-3">
            <legend className="sr-only">{t('override_legend')}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className={cn('mt-0.5', check)}
                checked={override !== null}
                onChange={(event) => {
                  setPreview(null);
                  setOverride(event.target.checked ? { amount: '', reason: '' } : null);
                }}
              />
              <span>
                {t('override')}
                <span className="block text-xs text-muted-foreground">{t('override_hint')}</span>
              </span>
            </label>
            {override && (
              <div className="space-y-3 pl-6">
                <Field id="m-override-amount" label={t('override_amount', { currency: r.currency })} error={err['override.amount']}>
                  <Input
                    id="m-override-amount"
                    inputMode="decimal"
                    className="w-36 num"
                    value={override.amount}
                    onChange={(event) => {
                      setPreview(null);
                      setOverride(o => o && { ...o, amount: event.target.value });
                    }}
                    {...describedBy('m-override-amount', err['override.amount'])}
                  />
                </Field>
                <Field id="m-override-reason" label={t('override_reason')} error={err['override.reason']}>
                  <Input
                    id="m-override-reason"
                    value={override.reason}
                    onChange={event => setOverride(o => o && { ...o, reason: event.target.value })}
                    {...describedBy('m-override-reason', err['override.reason'])}
                  />
                </Field>
              </div>
            )}
          </fieldset>
        )}

        <section
          aria-labelledby="m-review"
          aria-live="polite"
          className="space-y-2 border-t pt-4"
        >
          <h3 id="m-review" className="text-sm font-medium">{t('review_heading')}</h3>
          {preview?.ok
            ? (
                <>
                  <PriceChange preview={preview} currency={r.currency} />
                  {!preview.changed && (
                    <p className="text-xs text-muted-foreground">
                      {t('review_unchanged')}
                    </p>
                  )}
                </>
              )
            : reviewMessage
              ? <p className="text-sm text-destructive">{reviewMessage}</p>
              : <p className="text-sm text-muted-foreground">{t('review_hint')}</p>}
        </section>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={reviewing}
            onClick={() => startReview(async () => {
              const parsed = ModifyReservationInput.safeParse(input());
              setPreview(parsed.success
                ? await props.actions.preview(props.property.propertySlug, parsed.data) ?? { ok: false, code: 'INTERNAL', fieldErrors: {} }
                : { ok: false, code: 'VALIDATION_ERROR', fieldErrors: {} });
            })}
          >
            {reviewing ? t('reviewing') : t('review')}
          </Button>
          <Button type="submit" className="flex-1" pending={form.pending} disabled={!preview?.ok}>
            {form.pending ? t('saving') : t('save')}
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

function EndForm(props: Parameters<typeof ReservationActions>[0] & { kind: 'cancel' | 'no_show'; submissionKey: string; onDone: () => void; onClose: () => void }) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const c = r.cancellation;
  const [reason, setReason] = useState('');
  const [waiveFee, setWaiveFee] = useState(false);
  const messages = useMessages();
  const cancel = props.kind === 'cancel';
  const fee = cancel ? c.fee : c.noShowFee;
  const money = (decimal: string) => formatMoney(toMinor(decimal, r.currency), r.currency, locale);
  const charged = toMinor(fee, r.currency) > 0n;
  const form = useActionForm(
    cancel ? CancelReservationInput : NoShowInput,
    data => (cancel ? props.actions.cancel : props.actions.noShow)({ ...props.property, input: data, idempotencyKey: props.submissionKey }),
    props.onDone,
    messages,
  );
  const deadline = c.freeUntil
    ? new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', { timeZone: r.timezone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(c.freeUntil))
    : null;
  const terms = c.policy.type === 'non_refundable'
    ? t('policy_non_refundable')
    : cancel && c.free ? t('policy_free_until', { deadline: deadline! }) : t('policy_deadline_passed', { deadline: deadline! });

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(cancel ? { id: r.id, version: r.version, reason, waiveFee } : { id: r.id, version: r.version, waiveFee });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{cancel ? t('cancel_title', { number: r.confirmationNo }) : t('no_show_title', { number: r.confirmationNo })}</SheetTitle>
        <SheetDescription>{cancel ? t('cancel_description') : t('no_show_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        <dl className="rounded-md border bg-card text-sm">
          <div className="border-b px-4 py-2.5">
            <dt className="text-xs text-muted-foreground">{t('policy')}</dt>
            <dd>{terms}</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3 px-4 py-2.5">
            <dt>{t('fee')}</dt>
            <dd className={cn('num font-medium', waiveFee && `
              text-muted-foreground line-through
            `)}
            >
              {money(fee)}
            </dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">{t('fee_posting_note')}</p>
        {cancel && (
          <Field id="e-reason" label={t('cancel_reason')} error={form.fieldErrors.reason}>
            <textarea id="e-reason" className={textareaClass} value={reason} onChange={event => setReason(event.target.value)} {...describedBy('e-reason', form.fieldErrors.reason)} />
          </Field>
        )}
        {props.can.override && charged && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={cn('mt-0.5', check)} checked={waiveFee} onChange={event => setWaiveFee(event.target.checked)} />
            <span>
              {t('waive_fee')}
              <span className="block text-xs text-muted-foreground">{t('waive_fee_hint')}</span>
            </span>
          </label>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={props.onClose}>{cancel ? t('keep') : t('back')}</Button>
          <Button type="submit" variant="destructive" className="flex-1" pending={form.pending}>
            {form.pending ? t('saving') : cancel ? t('confirm_cancel') : t('confirm_no_show')}
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

/** A new departure for a guest in the house (FR-8.5): later sells nights at the plan's price, earlier releases them. */
function DepartureForm(props: Parameters<typeof ReservationActions>[0] & { submissionKey: string; onDone: (message: string) => void }) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const [departure, setDeparture] = useState(r.departure);
  const form = useActionForm(
    ChangeDepartureInput,
    input => props.actions.changeDeparture({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(t('departure_changed', { date: formatAd(departure, locale) })),
    {
      detailKeys: ['holders', 'nights', 'date', 'reasons', 'status', 'version'],
      explain: (_field, reason) => (reason === 'past' ? t('error_departure_past') : reason === 'too_long' ? t('error_too_long', { count: MAX_STAY_NIGHTS }) : reason === 'beyond_horizon' ? t('error_beyond_horizon') : undefined),
      summary: errors => (errors.version
        ? t('error_version')
        : errors.holders
          ? t('error_room_taken', { holders: errors.holders.join(', ') })
          : errors.roomTypeId ? t('error_sold_out') : errors.ratePlanId ? t('error_restricted') : errors.status ? t('error_status') : undefined),
    },
  );
  const nights = departure > r.arrival ? daysBetween(r.arrival, departure) : 0;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ id: r.id, version: r.version, departure });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('departure_title', { number: r.confirmationNo })}</SheetTitle>
        <SheetDescription>{t('departure_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        <Field id="d-departure" label={t('new_departure')} hint={t('departure_nights', { count: nights })} error={form.fieldErrors.departure}>
          <Input
            id="d-departure"
            type="date"
            className="w-44 num"
            min={addDays(props.businessDate, 1)}
            max={addDays(r.arrival, MAX_STAY_NIGHTS)}
            value={departure}
            onChange={event => setDeparture(event.target.value)}
            {...describedBy('d-departure', form.fieldErrors.departure, true)}
          />
        </Field>
        <p className="text-xs text-muted-foreground">
          {departure > r.departure ? t('departure_later') : departure < r.departure ? t('departure_earlier') : t('departure_same')}
        </p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={departure === r.departure || !departure}>
          {form.pending ? t('saving') : t('departure_save')}
        </Button>
      </SheetFooter>
    </form>
  );
}
