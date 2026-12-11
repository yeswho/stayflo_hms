'use client';

import type { TapeStay } from '../tape';
import type { ModificationPreview, PropertyAction, PropertyRef } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { daysBetween } from '@/utils/BusinessDate';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { PriceChange } from './PriceChange';

export type Requote = { stay: TapeStay; arrival: string; departure: string };

/**
 * The re-quote a resized bar asks for before saving (Unit 2.6, FR-6.3): the stay's new dates, its nights
 * priced before and after, then Save through modifyReservation with the version the chart was read at.
 */
export function TapeRequote(props: {
  requote: Requote;
  property: PropertyRef;
  currency: string;
  calendar: FiscalCalendar;
  preview: (propertySlug: string, input: unknown) => Promise<ModificationPreview | null>;
  modify: PropertyAction;
  submissionKey: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('TapeChart');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { stay, arrival, departure } = props.requote;
  const [preview, setPreview] = useState<ModificationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const input = {
    id: stay.reservationId,
    version: stay.version,
    roomTypeId: stay.roomTypeId,
    ratePlanId: stay.ratePlanId,
    arrival,
    departure,
    adults: stay.adults,
    children: stay.children,
    guarantee: stay.guarantee,
    specialRequests: stay.specialRequests ?? '',
    override: null,
  };
  const explain = (code: string, fieldErrors: Record<string, string[] | undefined>) => (code === 'VERSION_CONFLICT'
    ? t('requote_error_version')
    : code === 'NO_AVAILABILITY'
      ? t('requote_error_sold_out', { nights: (fieldErrors.nights ?? []).map(n => formatAd(n, locale)).join(', ') })
      : fieldErrors.arrival ? t('requote_error_past') : fieldErrors.ratePlanId ? t('requote_error_restricted') : t('requote_error_generic'));

  // Price the new dates once, when the sheet opens
  useEffect(() => {
    let current = true;
    props.preview(props.property.propertySlug, input).then((result) => {
      if (current) {
        setPreview(result ?? { ok: false, code: 'INTERNAL', fieldErrors: {} });
      }
    }, () => current && setPreview({ ok: false, code: 'INTERNAL', fieldErrors: {} }));
    return () => {
      current = false;
    };
    // The sheet is keyed by the requote, so its input never changes while it's open
  }, []);

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('requote_title', { number: stay.confirmationNo })}</SheetTitle>
        <SheetDescription>{t('requote_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5 text-sm">
        <dl className="grid grid-cols-[4rem_1fr] gap-x-3 gap-y-2">
          <dt className="text-muted-foreground">{t('requote_now')}</dt>
          <dd><Dates arrival={stay.arrival} departure={stay.departure} calendar={props.calendar} /></dd>
          <dt className="font-medium">{t('requote_new')}</dt>
          <dd className="font-medium"><Dates arrival={arrival} departure={departure} calendar={props.calendar} /></dd>
        </dl>
        <section aria-live="polite" className="border-t pt-4">
          {preview === null && <p className="text-muted-foreground">{t('requote_loading')}</p>}
          {preview?.ok && <PriceChange preview={preview} currency={props.currency} />}
          {preview && !preview.ok && <p className="text-destructive">{explain(preview.code, preview.fieldErrors)}</p>}
        </section>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={props.onCancel}>{t('requote_cancel')}</Button>
          <Button
            type="button"
            className="flex-1"
            pending={saving}
            disabled={!preview?.ok}
            onClick={() => startSaving(async () => {
              setError(null);
              const result = await props.modify({ ...props.property, input, idempotencyKey: props.submissionKey });
              if (result.ok) {
                props.onDone(t('resized', { number: stay.confirmationNo, arrival: formatAd(arrival, locale), departure: formatAd(departure, locale) }));
              } else {
                setError(explain(result.error.code, result.error.fieldErrors ?? {}));
              }
            })}
          >
            {saving ? t('requote_saving') : t('requote_save')}
          </Button>
        </div>
      </SheetFooter>
    </div>
  );
}

/** A stay's AD dates on one line; its BS dates (Nepal calendar) and nights under them. */
function Dates(props: { arrival: string; departure: string; calendar: FiscalCalendar }) {
  const t = useTranslations('TapeChart');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const bs = props.calendar === 'nepal' && isAdInBsRange(props.arrival) && isAdInBsRange(props.departure)
    ? `${formatBs(adToBs(props.arrival), { locale })} – ${formatBs(adToBs(props.departure), { locale })} · `
    : '';
  return (
    <>
      <span className="block num">{`${formatAd(props.arrival, locale)} – ${formatAd(props.departure, locale)}`}</span>
      <span className="block text-xs font-normal text-muted-foreground">{`${bs}${t('nights', { count: daysBetween(props.arrival, props.departure) })}`}</span>
    </>
  );
}
