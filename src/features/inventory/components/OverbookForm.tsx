'use client';

import type { ExplainField } from './useActionForm';
import type { ActionResult } from '@/server/action';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { daysBetween } from '@/utils/BusinessDate';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { SetOverbookAllowanceInput } from '../model';
import { describedBy, selectClass } from './formHelpers';
import { useActionForm } from './useActionForm';

const nightCount = (from: string, to: string) => {
  try {
    const n = daysBetween(from, to) + 1;
    return n > 0 ? n : 0;
  } catch {
    return 0;
  }
};

/** Sets how many extra bookings a room type may take on each night of a range (FR-4.4, ADR-006). */
export function OverbookForm(props: {
  types: { id: string; code: string; name: string }[];
  defaults: { roomTypeId: string; from: string; to: string };
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: (nights: number) => void;
}) {
  const t = useTranslations('InventoryPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState({ ...props.defaults, allowance: '1' });
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));

  const explain: ExplainField = (field, reason, detail) => {
    if (reason === 'past') {
      return t('error_past', { date: formatAd(props.businessDate, locale) });
    }
    if (reason === 'beyond_horizon') {
      return t('error_beyond_horizon', { date: formatAd(detail.horizon?.[0] ?? props.horizonEnd, locale) });
    }
    if (reason === 'below_sold') {
      return t('error_below_sold', { nights: (detail.nights ?? []).map(night => formatAd(night, locale)).join(', ') });
    }
    if (reason === undefined) {
      return field === 'allowance' ? t('invalid_allowance') : field === 'to' ? t('invalid_to') : field === 'from' ? t('invalid_from') : undefined;
    }
    return undefined;
  };
  const form = useActionForm(
    SetOverbookAllowanceInput,
    input => props.onSubmit(input),
    result => props.onSaved((result.data as { nights: number }).nights),
    explain,
  );
  const err = form.fieldErrors;
  const nights = nightCount(values.from, values.to);
  const allowance = /^\d+$/.test(values.allowance) ? Number(values.allowance) : Number.NaN;
  const bsHint = (date: string) => {
    try {
      return props.calendar === 'nepal' && isAdInBsRange(date) ? formatBs(adToBs(date), { locale }) : undefined;
    } catch {
      return undefined;
    }
  };

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, allowance });
      }}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <Field id="ob-type" label={t('field_room_type')} error={err.roomTypeId}>
          <select id="ob-type" className={selectClass} value={values.roomTypeId} onChange={set('roomTypeId')} {...describedBy('ob-type', err.roomTypeId)}>
            {props.types.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
          </select>
        </Field>

        <fieldset>
          <legend className="mb-3 text-sm font-medium">{t('field_nights')}</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field id="ob-from" label={t('field_from')} hint={bsHint(values.from)} error={err.from}>
              <Input
                id="ob-from"
                type="date"
                className="num"
                min={props.businessDate}
                max={props.horizonEnd}
                value={values.from}
                onChange={(event) => {
                  const from = event.target.value;
                  // Keep the range valid while typing: move the end along when the start passes it
                  setValues(current => ({ ...current, from, to: from && current.to < from ? from : current.to }));
                }}
                {...describedBy('ob-from', err.from, Boolean(bsHint(values.from)))}
              />
            </Field>
            <Field id="ob-to" label={t('field_to')} hint={bsHint(values.to)} error={err.to}>
              <Input
                id="ob-to"
                type="date"
                className="num"
                min={values.from || props.businessDate}
                max={props.horizonEnd}
                value={values.to}
                onChange={set('to')}
                {...describedBy('ob-to', err.to, Boolean(bsHint(values.to)))}
              />
            </Field>
          </div>
          <p
            aria-live="polite"
            className="mt-3 min-h-5 text-sm text-muted-foreground"
          >
            {nights > 0 ? t('nights_selected', { count: nights }) : null}
          </p>
        </fieldset>

        <Field id="ob-allowance" label={t('field_allowance')} hint={t('allowance_hint')} error={err.allowance}>
          <Input
            id="ob-allowance"
            className="w-28 num"
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            value={values.allowance}
            onChange={set('allowance')}
            {...describedBy('ob-allowance', err.allowance, true)}
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
        <Button type="submit" disabled={form.pending}>
          {nights > 0 ? t('submit_count', { count: nights }) : t('submit')}
        </Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
