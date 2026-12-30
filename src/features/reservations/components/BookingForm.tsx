'use client';

import type { BookingOffer, BookingStay, PropertyAction, PropertyRef } from './types';
import type { ExplainField } from '@/components/form/useActionForm';
import type { VehicleDraft } from '@/components/vehicleDrafts';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toDrafts, useVehicleMessages } from '@/components/vehicleDrafts';
import { VehicleFields } from '@/components/VehicleFields';
import { cn } from '@/utils/Helpers';
import { divRoundHalfUp, formatMoney, toDecimalString, toMinor } from '@/utils/money';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { CreateReservationInput, GUARANTEES, MANUAL_SOURCES } from '../model';

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * The right-hand side of the booking page (FR-6.1): what is being sold (from the availability panel), the
 * booking details, an optional rate override with its reason (`reservation.override_rate`, FR-6.6), and
 * Book. The server re-quotes and re-checks inventory; a lost race comes back as sold out.
 */
export function BookingForm(props: {
  property: PropertyRef;
  offer: BookingOffer | null;
  stay: BookingStay | null;
  guest: { id: string; name: string } | null;
  currency: string;
  calendar: FiscalCalendar;
  canOverride: boolean;
  createReservation: PropertyAction;
  /** The vehicles of the guest's last stay here, offered for this one (FR-26.1); absent without `reservation.create`. */
  lookupVehicles?: (propertySlug: string, guestId: string) => Promise<{ plate: string; kind: VehicleDraft['kind']; note: string | null }[] | null>;
  submissionKey: string;
  onBooked: (result: { id: string; confirmationNo: string }) => void;
  /** The offer sold out or became restricted at submit: the host searches again. */
  onStale: () => void;
}) {
  const t = useTranslations('Booking');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState({ source: 'phone', guarantee: 'none', specialRequests: '' });
  const [override, setOverride] = useState<{ amount: string; reason: string } | null>(null);
  const [vehicles, setVehicles] = useState<VehicleDraft[]>([]);
  const [offered, setOffered] = useState<{ guestId: string; vehicles: VehicleDraft[] } | null>(null);
  const { offer, stay, guest } = props;
  const lookupVehicles = props.lookupVehicles;
  const guestId = guest?.id ?? null;

  // A returning guest: offer the vehicles of their last stay (one press adds them, FR-26.1)
  useEffect(() => {
    if (!guestId || !lookupVehicles) {
      return;
    }
    let live = true;
    void lookupVehicles(props.property.propertySlug, guestId).then(
      found => live && setOffered({ guestId, vehicles: toDrafts(found ?? []) }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [guestId, lookupVehicles, props.property.propertySlug]);
  const date = (ad: string) => formatAd(ad, locale);
  const bs = (ad: string) => (props.calendar === 'nepal' && isAdInBsRange(ad) ? formatBs(adToBs(ad), { locale }) : null);
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const sources: Record<(typeof MANUAL_SOURCES)[number], string> = { walk_in: t('source_walk_in'), phone: t('source_phone'), email: t('source_email'), direct: t('source_direct') };
  const guarantees: Record<(typeof GUARANTEES)[number], string> = { none: t('guarantee_none'), card: t('guarantee_card'), deposit: t('guarantee_deposit'), company: t('guarantee_company') };

  const vehicleMessage = useVehicleMessages();
  const explain: ExplainField = (field, reason) => {
    const aboutVehicle = vehicleMessage(field, reason);
    if (aboutVehicle) {
      return aboutVehicle;
    }
    if (field === 'guestId') {
      return t('error_guest');
    }
    if (reason === 'sold_out') {
      return t('error_sold_out');
    }
    if (reason === 'restricted' || reason === 'unavailable') {
      return t('error_restricted');
    }
    if (reason === 'past') {
      return t('error_past');
    }
    if (reason === 'forbidden') {
      return t('error_override_forbidden');
    }
    if (field === 'override.amount') {
      return t('error_override_amount');
    }
    if (field === 'override.reason') {
      return t('error_override_reason');
    }
    return undefined;
  };
  const form = useActionForm(
    CreateReservationInput,
    async (input) => {
      const result = await props.createReservation({ ...props.property, input, idempotencyKey: props.submissionKey });
      if (!result.ok && (result.error.code === 'NO_AVAILABILITY' || result.error.fieldErrors?.ratePlanId)) {
        props.onStale();
      }
      return result;
    },
    result => props.onBooked(result.data as { id: string; confirmationNo: string }),
    {
      explain,
      detailKeys: ['reasons', 'date'],
      summary: errors => (errors.roomTypeId?.[0] === 'sold_out'
        ? t('error_sold_out')
        : errors.ratePlanId
          ? t('error_restricted')
          : errors.guestId ? t('error_guest') : undefined),
    },
  );
  const err = form.fieldErrors;
  let overrideMinor: bigint | null = null;
  try {
    overrideMinor = override && /^\d{1,9}(?:\.\d{1,3})?$/.test(override.amount.trim()) ? toMinor(override.amount.trim(), props.currency) : null;
  } catch {}
  const missing = !offer || !stay ? t('missing_offer') : !guest ? t('missing_guest') : null;

  return (
    <form
      noValidate
      aria-labelledby="booking-heading"
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!offer || !stay) {
          return;
        }
        form.submit({
          guestId: guest?.id ?? '',
          roomTypeId: offer.roomType.id,
          ratePlanId: offer.plan.id,
          ...stay,
          ...values,
          override,
          ...(vehicles.length > 0 && { vehicles }),
        });
      }}
    >
      <h2 id="booking-heading" className="text-sm font-medium">{t('section_booking')}</h2>

      {offer && stay
        ? (
            <dl className="rounded-md border bg-card text-sm">
              <div className="border-b px-4 py-2.5">
                <dt className="sr-only">{t('summary_room')}</dt>
                <dd>
                  <span className="num font-medium">{offer.roomType.code}</span>
                  <span className="ml-2">{offer.roomType.name}</span>
                  <span className="mt-0.5 block text-muted-foreground">
                    <span className="num">{offer.plan.code}</span>
                    {` · ${offer.plan.name} · `}
                    <abbr className="num no-underline">{offer.plan.mealPlan}</abbr>
                  </span>
                </dd>
              </div>
              <div className="border-b px-4 py-2.5">
                <dt className="sr-only">{t('summary_dates')}</dt>
                <dd>
                  <span className="num">{`${date(stay.arrival)} – ${date(stay.departure)}`}</span>
                  {bs(stay.arrival) && bs(stay.departure) && (
                    <span className="block text-xs text-muted-foreground">{`${bs(stay.arrival)} – ${bs(stay.departure)}`}</span>
                  )}
                  <span className="mt-0.5 block text-muted-foreground">
                    {`${t('nights', { count: offer.nights })} · ${t('guests', { adults: stay.adults, children: stay.children })}`}
                  </span>
                </dd>
              </div>
              <div className="
                flex items-baseline justify-between gap-3 px-4 py-2.5
              "
              >
                <dt className="text-muted-foreground">{override ? t('summary_quoted_total') : t('summary_total')}</dt>
                <dd className={cn('num', override
                  ? `text-muted-foreground line-through`
                  : `font-medium`)}
                >
                  {money(offer.totalMinor)}
                </dd>
              </div>
              <p className="border-t px-4 py-2 text-xs text-muted-foreground">{offer.plan.taxInclusive ? t('taxes_included') : t('taxes_at_checkout')}</p>
            </dl>
          )
        : (
            <p className="
              rounded-md border border-dashed bg-card px-4 py-5 text-sm
              text-muted-foreground
            "
            >
              {t('missing_offer')}
            </p>
          )}

      <div className="grid grid-cols-2 gap-3">
        <Field id="b-source" label={t('field_source')} error={err.source}>
          <select id="b-source" className={selectClass} value={values.source} onChange={event => setValues(v => ({ ...v, source: event.target.value }))}>
            {MANUAL_SOURCES.map(source => <option key={source} value={source}>{sources[source]}</option>)}
          </select>
        </Field>
        <Field id="b-guarantee" label={t('field_guarantee')} error={err.guarantee}>
          <select id="b-guarantee" className={selectClass} value={values.guarantee} onChange={event => setValues(v => ({ ...v, guarantee: event.target.value }))}>
            {GUARANTEES.map(guarantee => <option key={guarantee} value={guarantee}>{guarantees[guarantee]}</option>)}
          </select>
        </Field>
      </div>
      <Field id="b-requests" label={t('field_special_requests')} hint={t('special_requests_hint')} error={err.specialRequests}>
        <textarea
          id="b-requests"
          className={textareaClass}
          value={values.specialRequests}
          onChange={event => setValues(v => ({ ...v, specialRequests: event.target.value }))}
          {...describedBy('b-requests', err.specialRequests, true)}
        />
      </Field>

      <VehicleFields
        id="b-vehicles"
        value={vehicles}
        onChange={setVehicles}
        errors={err}
        offered={offered && offered.guestId === guestId ? offered.vehicles : []}
      />

      {props.canOverride && offer && (
        <fieldset className="space-y-3">
          <legend className="sr-only">{t('override_legend')}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className={cn('mt-0.5', check)}
              checked={override !== null}
              onChange={event => setOverride(event.target.checked
                ? { amount: toDecimalString(divRoundHalfUp(offer.totalMinor, BigInt(Math.max(1, offer.nights))), props.currency), reason: '' }
                : null)}
            />
            <span>
              {t('field_override')}
              <span className="block text-xs text-muted-foreground">{t('override_hint')}</span>
            </span>
          </label>
          {override && (
            <div className="space-y-3 pl-6">
              <Field id="b-override-amount" label={t('field_override_amount', { currency: props.currency })} error={err['override.amount']}>
                <Input
                  id="b-override-amount"
                  inputMode="decimal"
                  className="w-36 num"
                  value={override.amount}
                  onChange={event => setOverride(o => o && { ...o, amount: event.target.value })}
                  {...describedBy('b-override-amount', err['override.amount'])}
                />
              </Field>
              <Field id="b-override-reason" label={t('field_override_reason')} error={err['override.reason']}>
                <Input
                  id="b-override-reason"
                  value={override.reason}
                  onChange={event => setOverride(o => o && { ...o, reason: event.target.value })}
                  {...describedBy('b-override-reason', err['override.reason'])}
                />
              </Field>
              {overrideMinor !== null && (
                <p className="text-sm">
                  {t('override_total')}
                  {' '}
                  <span className="num font-medium">
                    {money(overrideMinor * BigInt(offer.nights))}
                  </span>
                </p>
              )}
            </div>
          )}
        </fieldset>
      )}

      <div className="space-y-2 border-t pt-4">
        <Button type="submit" className="w-full" pending={form.pending} disabled={missing !== null} aria-describedby={missing ? 'b-missing' : undefined}>
          {form.pending ? t('booking') : t('book')}
        </Button>
        {missing && <p id="b-missing" className="text-xs text-muted-foreground">{missing}</p>}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
