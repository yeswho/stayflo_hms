'use client';

import type { RoomTools } from './RoomForm';
import type { BookingChoices, DeparturePreview, ModificationPreview, PropertyAction, PropertyRef, ReservationDetail } from './types';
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
import { formatAd, formatInstant } from '@/utils/nepali-date';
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
    previewDeparture: (propertySlug: string, input: unknown) => Promise<DeparturePreview | null>;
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
    ? formatInstant(c.freeUntil, locale, r.timezone)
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

/**
 * A new departure for a guest in the house (FR-8.5): later sells nights in the same room, earlier releases
 * them. A review shows each extra night at the plan's price beside the current rate (the last night's
 * price) before saving; where they differ, or the plan has no price, someone who may override the rate can
 * keep the current rate with a reason.
 */
function DepartureForm(props: Parameters<typeof ReservationActions>[0] & { submissionKey: string; onDone: (message: string) => void }) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const [departure, setDeparture] = useState(r.departure);
  const [preview, setPreview] = useState<DeparturePreview | null>(null);
  const [keep, setKeep] = useState(false);
  const [reason, setReason] = useState('');
  const [reviewing, startReview] = useTransition();
  const nightList = (nights: string[] | undefined) => (nights ?? []).map(n => formatAd(n, locale)).join(', ');
  const restricted = (errors: Record<string, string[]>) => (errors.reasons?.includes('stop_sell')
    ? t('error_stop_sell_nights', { nights: nightList(errors.nights) })
    : errors.reasons?.includes('no_price') ? t('error_no_price_nights', { nights: nightList(errors.nights) }) : t('error_restricted'));
  const summary = (errors: Record<string, string[]>) => (errors.version
    ? t('error_version')
    : errors.holders
      ? t('error_room_taken', { holders: errors.holders.join(', ') })
      : errors.roomTypeId
        ? t('error_sold_out_nights', { nights: nightList(errors.nights) })
        : errors.ratePlanId
          ? restricted(errors)
          : errors.keepRate ? t('error_forbidden') : errors.status ? t('error_status') : undefined);
  const explain: ExplainField = (field, why) => (why === 'past'
    ? t('error_departure_past')
    : why === 'too_long'
      ? t('error_too_long', { count: MAX_STAY_NIGHTS })
      : why === 'beyond_horizon' ? t('error_beyond_horizon') : field === 'keepRate.reason' ? t('error_reason') : undefined);
  const form = useActionForm(
    ChangeDepartureInput,
    input => props.actions.changeDeparture({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(t('departure_changed', { date: formatAd(departure, locale) })),
    { detailKeys: ['holders', 'nights', 'date', 'reasons', 'status', 'version'], explain, summary },
  );
  const nights = departure > r.arrival ? daysBetween(r.arrival, departure) : 0;
  const ready = preview?.ok ? preview : null;
  const later = ready?.direction === 'later' ? ready : null;
  // A night the plan has no price for leaves only the current rate, for someone who may override it
  const keeping = later !== null && props.can.override && (keep || later.unpriced.length > 0);
  const input = () => ({ id: r.id, version: r.version, departure, keepRate: keeping ? { reason } : null });
  const canSave = ready !== null && ready.direction !== 'same' && (!later || later.unpriced.length === 0 || keeping);
  const reviewError = preview && !preview.ok
    ? (explain('departure', preview.fieldErrors.departure?.[0], preview.fieldErrors) ?? summary(preview.fieldErrors) ?? t('error_review'))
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
            onChange={(event) => {
              setPreview(null);
              setDeparture(event.target.value);
            }}
            {...describedBy('d-departure', form.fieldErrors.departure, true)}
          />
        </Field>
        <p className="text-xs text-muted-foreground">
          {departure > r.departure ? t('departure_later') : departure < r.departure ? t('departure_earlier') : t('departure_same')}
        </p>

        <section
          aria-labelledby="d-review"
          aria-live="polite"
          className="space-y-3 border-t pt-4"
        >
          <h3 id="d-review" className="text-sm font-medium">{t('review_heading')}</h3>
          {ready?.direction === 'earlier'
            ? (
                <PriceChange
                  preview={{ ok: true, changed: true, nights: ready.nights.map(n => ({ night: n.night, before: n.amount, after: null })), totalBefore: ready.totalBefore, totalAfter: ready.totalAfter! }}
                  currency={r.currency}
                />
              )
            : later
              ? (
                  <ExtensionReview
                    preview={later}
                    currency={r.currency}
                    canOverride={props.can.override}
                    keeping={keeping}
                    reason={reason}
                    reasonError={form.fieldErrors['keepRate.reason']}
                    onKeep={setKeep}
                    onReason={setReason}
                  />
                )
              : reviewError
                ? <p className="text-sm text-destructive">{reviewError}</p>
                : <p className="text-sm text-muted-foreground">{ready ? t('departure_same') : t('departure_review_hint')}</p>}
        </section>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={reviewing || departure === r.departure || !departure}
            onClick={() => startReview(async () => {
              const parsed = ChangeDepartureInput.safeParse({ id: r.id, version: r.version, departure, keepRate: null });
              setPreview(parsed.success
                ? await props.actions.previewDeparture(props.property.propertySlug, parsed.data) ?? { ok: false, code: 'INTERNAL', fieldErrors: {} }
                : { ok: false, code: 'VALIDATION_ERROR', fieldErrors: {} });
            })}
          >
            {reviewing ? t('reviewing') : t('review')}
          </Button>
          <Button type="submit" className="flex-1" pending={form.pending} disabled={!canSave}>
            {form.pending ? t('saving') : t('departure_save')}
          </Button>
        </div>
      </SheetFooter>
    </form>
  );
}

/**
 * The extra nights of a later departure at the plan's price, each beside the current rate, the totals both
 * ways, and the choice to keep the current rate when they differ or a night has no price.
 */
function ExtensionReview(props: {
  preview: Extract<DeparturePreview, { ok: true }>;
  currency: string;
  canOverride: boolean;
  keeping: boolean;
  reason: string;
  reasonError: string | undefined;
  onKeep: (keep: boolean) => void;
  onReason: (reason: string) => void;
}) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { preview } = props;
  const minor = (decimal: string) => toMinor(decimal, props.currency);
  const money = (amount: bigint) => formatMoney(amount, props.currency, locale);
  const current = minor(preview.current);
  const priced = preview.nights.filter(n => n.amount !== null);
  // What the plan's price costs over the current rate, on the nights it has a price for
  const difference = priced.reduce((sum, n) => sum + minor(n.amount!) - current, 0n);
  const differs = priced.some(n => minor(n.amount!) !== current);
  const unpriced = preview.unpriced.length > 0;
  const signed = (amount: bigint) => (amount > 0n ? `+${money(amount)}` : money(amount));
  const total = props.keeping ? preview.totalKept! : preview.totalAfter;

  return (
    <div className="space-y-3">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('departure_caption')}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 text-left font-medium">{t('night')}</th>
            <th scope="col" className="py-1 text-right font-medium">{t('departure_plan_price')}</th>
            <th scope="col" className="py-1 text-right font-medium">{t('departure_vs_current')}</th>
          </tr>
        </thead>
        <tbody>
          {preview.nights.map((n) => {
            const delta = n.amount === null ? null : minor(n.amount) - current;
            return (
              <tr key={n.night} className="border-t">
                <th scope="row" className="py-1.5 text-left num font-normal">{formatAd(n.night, locale)}</th>
                <td className="py-1.5 text-right num">
                  {n.amount === null ? <span className="text-destructive">{t('departure_no_price')}</span> : money(minor(n.amount))}
                </td>
                <td className={cn('py-1.5 text-right num', delta === 0n || delta === null
                  ? `text-muted-foreground`
                  : `font-medium text-signal-warn`)}
                >
                  {delta === null ? '–' : delta === 0n ? t('departure_same_rate') : signed(delta)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="space-y-1 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{t('departure_current_rate')}</dt>
          <dd className="num">{money(current)}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{t('departure_total_now')}</dt>
          <dd className="num">{money(minor(preview.totalBefore))}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3 font-medium">
          <dt>{t('departure_total_after')}</dt>
          <dd className="num">{total === null ? '–' : money(minor(total))}</dd>
        </div>
      </dl>

      {(differs || unpriced) && (
        <div className="
          space-y-1 rounded-md border border-signal-warn/40 bg-signal-warn/10
          px-3 py-2.5 text-sm
        "
        >
          {unpriced && <p>{t('departure_unpriced', { nights: preview.unpriced.map(n => formatAd(n, locale)).join(', ') })}</p>}
          {differs && <p>{difference > 0n ? t('departure_costs_more', { amount: money(difference) }) : difference < 0n ? t('departure_costs_less', { amount: money(-difference) }) : t('departure_costs_mixed')}</p>}
          {!props.canOverride && <p className="text-muted-foreground">{unpriced ? t('departure_unpriced_ask') : t('departure_tell_guest')}</p>}
        </div>
      )}

      {props.canOverride && (differs || unpriced) && (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('departure_choice_legend')}</legend>
          <label className={cn('flex items-start gap-2 text-sm', unpriced && `
            text-muted-foreground
          `)}
          >
            <input type="radio" name="d-rate" className={cn('mt-0.5', check)} checked={!props.keeping} disabled={unpriced} onChange={() => props.onKeep(false)} />
            <span>
              {t('departure_use_plan')}
              <span className="block num text-xs text-muted-foreground">
                {preview.totalAfter === null ? t('departure_no_price_short') : t('departure_new_total', { total: money(minor(preview.totalAfter)) })}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="radio" name="d-rate" className={cn('mt-0.5', check)} checked={props.keeping} onChange={() => props.onKeep(true)} />
            <span>
              {t('departure_keep_rate', { rate: money(current) })}
              <span className="block num text-xs text-muted-foreground">{t('departure_new_total', { total: money(minor(preview.totalKept!)) })}</span>
            </span>
          </label>
          {props.keeping && (
            <div className="pl-6">
              <Field id="d-keep-reason" label={t('departure_keep_reason')} error={props.reasonError}>
                <Input id="d-keep-reason" value={props.reason} onChange={event => props.onReason(event.target.value)} {...describedBy('d-keep-reason', props.reasonError)} />
              </Field>
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
