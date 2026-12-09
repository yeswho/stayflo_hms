'use client';

import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionResult } from '@/server/action';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatAd } from '@/utils/nepali-date';
import { SetRestrictionsInput } from '../model';
import { countNights } from './gridHelpers';
import { NightRangeFields } from './NightRangeFields';
import { WeekdayField } from './WeekdayField';

const check = `
  mt-0.5 size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;
const ALL = 'all';

/**
 * Sets the restrictions of a scope (this plan or all plans, one room type or all) over a range of nights
 * (FR-4.3), replacing what those nights had for that scope. "Clear" removes them.
 */
export function RestrictionsForm(props: {
  plan: { id: string; code: string };
  types: { id: string; code: string; name: string }[];
  defaults: { from: string; to: string };
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: (nights: number, cleared: boolean) => void;
}) {
  const t = useTranslations('RateGridPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState({
    scopePlan: props.plan.id,
    scopeType: ALL,
    ...props.defaults,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    minLos: '',
    maxLos: '',
    cta: false,
    ctd: false,
    stopSell: false,
  });
  const flag = (key: 'cta' | 'ctd' | 'stopSell') => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues(v => ({ ...v, [key]: event.target.checked }));

  const explain: ExplainField = (field, reason, detail) => {
    const server: Record<string, string | undefined> = {
      past: t('error_past', { date: formatAd(props.businessDate, locale) }),
      beyond_horizon: t('error_beyond_horizon', { date: formatAd(detail.horizon?.[0] ?? props.horizonEnd, locale) }),
      inactive: t('error_type_inactive'),
    };
    if (reason) {
      return server[reason];
    }
    const invalid: Record<string, string> = {
      from: t('invalid_from'),
      to: t('invalid_to'),
      weekdays: t('invalid_weekdays'),
      minLos: t('invalid_los'),
      maxLos: t('invalid_max_los'),
    };
    return invalid[field];
  };
  const form = useActionForm(
    SetRestrictionsInput,
    input => props.onSubmit(input),
    (result) => {
      const data = result.data as { nights: number; cleared: boolean };
      props.onSaved(data.nights, data.cleared);
    },
    { explain, detailKeys: ['horizon'] },
  );
  const err = form.fieldErrors;
  const nights = countNights(values.from, values.to, values.weekdays);
  const los = (text: string) => (text.trim() === '' ? null : /^\d+$/.test(text.trim()) ? Number.parseInt(text, 10) : Number.NaN);

  const submit = (clear: boolean) => form.submit({
    ratePlanId: values.scopePlan === ALL ? null : values.scopePlan,
    roomTypeId: values.scopeType === ALL ? null : values.scopeType,
    from: values.from,
    to: values.to,
    weekdays: values.weekdays,
    ...(clear
      ? { minLos: null, maxLos: null, cta: false, ctd: false, stopSell: false }
      : { minLos: los(values.minLos), maxLos: los(values.maxLos), cta: values.cta, ctd: values.ctd, stopSell: values.stopSell }),
  });

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit(false);
      }}
    >
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-5">
        <div className="grid grid-cols-2 gap-3">
          <Field id="rf-plan" label={t('field_scope_plan')}>
            <select id="rf-plan" className={selectClass} value={values.scopePlan} onChange={event => setValues(v => ({ ...v, scopePlan: event.target.value }))}>
              <option value={props.plan.id}>{props.plan.code}</option>
              <option value={ALL}>{t('scope_all_plans')}</option>
            </select>
          </Field>
          <Field id="rf-type" label={t('field_scope_type')}>
            <select id="rf-type" className={selectClass} value={values.scopeType} onChange={event => setValues(v => ({ ...v, scopeType: event.target.value }))}>
              <option value={ALL}>{t('scope_all_types')}</option>
              {props.types.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
            </select>
          </Field>
        </div>

        <div className="space-y-4">
          <NightRangeFields
            idPrefix="rf"
            from={values.from}
            to={values.to}
            onChange={range => setValues(v => ({ ...v, ...range }))}
            businessDate={props.businessDate}
            horizonEnd={props.horizonEnd}
            calendar={props.calendar}
            errors={{ from: err.from, to: err.to }}
          />
          <WeekdayField id="rf-weekdays" value={values.weekdays} onChange={weekdays => setValues(v => ({ ...v, weekdays }))} error={err.weekdays} />
          <p
            aria-live="polite"
            className="min-h-5 text-sm text-muted-foreground"
          >
            {nights > 0 ? t('nights_selected', { count: nights }) : null}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field id="rf-min" label={t('field_min_los')} error={err.minLos}>
            <Input id="rf-min" className="w-24 text-right num" inputMode="numeric" value={values.minLos} onChange={event => setValues(v => ({ ...v, minLos: event.target.value }))} {...describedBy('rf-min', err.minLos)} />
          </Field>
          <Field id="rf-max" label={t('field_max_los')} error={err.maxLos}>
            <Input id="rf-max" className="w-24 text-right num" inputMode="numeric" value={values.maxLos} onChange={event => setValues(v => ({ ...v, maxLos: event.target.value }))} {...describedBy('rf-max', err.maxLos)} />
          </Field>
        </div>

        <fieldset className="space-y-3">
          <legend className="sr-only">{t('field_flags')}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={check} checked={values.cta} onChange={flag('cta')} />
            <span>
              {t('field_cta')}
              <span className="block text-xs text-muted-foreground">{t('cta_hint')}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={check} checked={values.ctd} onChange={flag('ctd')} />
            <span>
              {t('field_ctd')}
              <span className="block text-xs text-muted-foreground">{t('ctd_hint')}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={check} checked={values.stopSell} onChange={flag('stopSell')} />
            <span>
              {t('field_stop_sell')}
              <span className="block text-xs text-muted-foreground">{t('stop_sell_hint')}</span>
            </span>
          </label>
        </fieldset>
        <p className="text-xs text-muted-foreground">{t('restrictions_replace_hint')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
        <Button type="submit" disabled={form.pending}>{t('submit_restrictions')}</Button>
        <Button type="button" variant="outline" className="ml-auto" disabled={form.pending} onClick={() => submit(true)}>
          {t('clear_restrictions')}
        </Button>
        {form.message && (
          <p
            role="alert"
            className="w-full text-sm text-destructive"
          >
            {form.message}
          </p>
        )}
      </div>
    </form>
  );
}
