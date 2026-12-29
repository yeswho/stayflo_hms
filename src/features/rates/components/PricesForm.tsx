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
import { LockPricesInput, SetPricesInput } from '../model';
import { countNights } from './gridHelpers';
import { NightRangeFields } from './NightRangeFields';
import { WeekdayField } from './WeekdayField';

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** Sets or adjusts a base plan's prices for some room types over a range of nights and weekdays (FR-4.2). */
export function PricesForm(props: {
  plan: { id: string; code: string };
  types: { id: string; code: string; name: string }[];
  defaults: { from: string; to: string };
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  currency: string;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  /** Locks or unlocks the nights (Unit 12.3): locked nights keep the price staff set; rules skip them. */
  onLock: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: (cells: number, mode: 'set' | 'adjust' | 'lock' | 'unlock') => void;
}) {
  const t = useTranslations('RateGridPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState({
    roomTypeIds: props.types.map(type => type.id),
    ...props.defaults,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    mode: 'set' as 'set' | 'adjust' | 'lock' | 'unlock',
    amount: '',
    extraAdult: '',
    extraChild: '',
    direction: 'higher' as 'higher' | 'lower',
    adjustment: '',
    unit: 'percent' as 'percent' | 'amount',
  });
  const set = (key: 'amount' | 'extraAdult' | 'extraChild' | 'adjustment') => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));

  const explain: ExplainField = (field, reason, detail) => {
    const server: Record<string, string | undefined> = {
      past: t('error_past', { date: formatAd(props.businessDate, locale) }),
      beyond_horizon: t('error_beyond_horizon', { date: formatAd(detail.horizon?.[0] ?? props.horizonEnd, locale) }),
      decimals: t('error_decimals', { currency: props.currency }),
      not_positive: t('error_not_positive', { nights: (detail.nights ?? []).map(night => formatAd(night, locale)).join(', ') }),
      inactive: t('error_type_inactive'),
      derived: t('error_derived'),
    };
    if (reason) {
      return server[reason];
    }
    const invalid: Record<string, string> = {
      'roomTypeIds': t('invalid_room_types'),
      'from': t('invalid_from'),
      'to': t('invalid_to'),
      'weekdays': t('invalid_weekdays'),
      'change.amount': t('invalid_price'),
      'change.extraAdult': t('invalid_extra'),
      'change.extraChild': t('invalid_extra'),
      'change.by.percent': t('invalid_percent'),
      'change.by.amount': t('invalid_amount'),
    };
    return invalid[field];
  };
  const form = useActionForm(
    SetPricesInput,
    input => props.onSubmit(input),
    result => props.onSaved((result.data as { cells: number }).cells, values.mode),
    { explain, detailKeys: ['nights', 'horizon'] },
  );
  const lockForm = useActionForm(
    LockPricesInput,
    input => props.onLock(input),
    result => props.onSaved((result.data as { cells: number }).cells, values.mode),
    { explain, detailKeys: ['nights', 'horizon'] },
  );
  const locking = values.mode === 'lock' || values.mode === 'unlock';
  const active = locking ? lockForm : form;
  const errors = active.fieldErrors;
  const err = (...fields: string[]) => fields.map(field => errors[field]).find(Boolean);
  const nights = countNights(values.from, values.to, values.weekdays);
  const cells = nights * values.roomTypeIds.length;
  const adjustError = err('change.by.percent', 'change.by.amount', 'adjustAmount', 'adjust');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const range = { ratePlanId: props.plan.id, roomTypeIds: values.roomTypeIds, from: values.from, to: values.to, weekdays: values.weekdays };
    if (locking) {
      lockForm.submit({ ...range, locked: values.mode === 'lock' });
      return;
    }
    const signed = `${values.direction === 'lower' ? '-' : ''}${values.adjustment.trim()}`;
    form.submit({
      ratePlanId: props.plan.id,
      roomTypeIds: values.roomTypeIds,
      from: values.from,
      to: values.to,
      weekdays: values.weekdays,
      change: values.mode === 'set'
        ? { mode: 'set', amount: values.amount, extraAdult: values.extraAdult, extraChild: values.extraChild }
        : { mode: 'adjust', by: values.unit === 'percent' ? { kind: 'percent', percent: signed } : { kind: 'amount', amount: signed } },
    });
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-5">
        <fieldset aria-describedby={err('roomTypeIds') ? 'pf-types-error' : undefined}>
          <legend className="mb-2 text-sm font-medium">{t('field_room_types')}</legend>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2">
            {props.types.map(type => (
              <label key={type.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className={check}
                  checked={values.roomTypeIds.includes(type.id)}
                  onChange={event => setValues(v => ({
                    ...v,
                    roomTypeIds: event.target.checked ? [...v.roomTypeIds, type.id] : v.roomTypeIds.filter(id => id !== type.id),
                  }))}
                />
                <span className="num font-medium">{type.code}</span>
                <span className="truncate text-muted-foreground">{type.name}</span>
              </label>
            ))}
          </div>
          {err('roomTypeIds') && (
            <p
              id="pf-types-error"
              className="mt-1.5 text-xs text-destructive"
            >
              {err('roomTypeIds')}
            </p>
          )}
        </fieldset>

        <div className="space-y-4">
          <NightRangeFields
            idPrefix="pf"
            from={values.from}
            to={values.to}
            onChange={range => setValues(v => ({ ...v, ...range }))}
            businessDate={props.businessDate}
            horizonEnd={props.horizonEnd}
            calendar={props.calendar}
            errors={{ from: err('from'), to: err('to') }}
          />
          <WeekdayField id="pf-weekdays" value={values.weekdays} onChange={weekdays => setValues(v => ({ ...v, weekdays }))} error={err('weekdays')} />
          <p
            aria-live="polite"
            className="min-h-5 text-sm text-muted-foreground"
          >
            {cells > 0 ? t('cells_selected', { nights, types: values.roomTypeIds.length }) : null}
          </p>
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">{t('field_change')}</legend>
          <div className="grid grid-cols-2 gap-x-5 gap-y-2">
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="pf-mode" className={check} checked={values.mode === 'set'} onChange={() => setValues(v => ({ ...v, mode: 'set' }))} />
              {t('mode_set')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="pf-mode" className={check} checked={values.mode === 'adjust'} onChange={() => setValues(v => ({ ...v, mode: 'adjust' }))} />
              {t('mode_adjust')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="pf-mode" className={check} checked={values.mode === 'lock'} onChange={() => setValues(v => ({ ...v, mode: 'lock' }))} />
              {t('mode_lock')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="pf-mode" className={check} checked={values.mode === 'unlock'} onChange={() => setValues(v => ({ ...v, mode: 'unlock' }))} />
              {t('mode_unlock')}
            </label>
          </div>

          {locking && <p className="border-l pl-4 text-sm text-muted-foreground">{values.mode === 'lock' ? t('lock_hint') : t('unlock_hint')}</p>}
          {!locking && values.mode === 'set' && (
            <div className="space-y-3 border-l pl-4">
              <Field id="pf-amount" label={t('field_price', { currency: props.currency })} hint={t('price_hint')} error={err('change.amount', 'amount')}>
                <Input id="pf-amount" className="w-36 text-right num" inputMode="decimal" autoComplete="off" value={values.amount} onChange={set('amount')} {...describedBy('pf-amount', err('change.amount', 'amount'), true)} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field id="pf-extra-adult" label={t('field_extra_adult')} error={err('change.extraAdult', 'extraAdult')}>
                  <Input id="pf-extra-adult" className="text-right num" inputMode="decimal" autoComplete="off" value={values.extraAdult} onChange={set('extraAdult')} {...describedBy('pf-extra-adult', err('change.extraAdult', 'extraAdult'))} />
                </Field>
                <Field id="pf-extra-child" label={t('field_extra_child')} error={err('change.extraChild', 'extraChild')}>
                  <Input id="pf-extra-child" className="text-right num" inputMode="decimal" autoComplete="off" value={values.extraChild} onChange={set('extraChild')} {...describedBy('pf-extra-child', err('change.extraChild', 'extraChild'))} />
                </Field>
              </div>
              <p className="text-xs text-muted-foreground">{t('extra_hint')}</p>
            </div>
          )}
          {!locking && values.mode === 'adjust' && (
            <div className="space-y-1.5 border-l pl-4">
              <label htmlFor="pf-direction" className="text-sm font-medium">{t('field_adjustment')}</label>
              <div className="grid grid-cols-[1fr_6rem_5.5rem] gap-2">
                <select
                  id="pf-direction"
                  className={selectClass}
                  value={values.direction}
                  onChange={event => setValues(v => ({ ...v, direction: event.target.value as 'higher' | 'lower' }))}
                >
                  <option value="higher">{t('adjust_higher')}</option>
                  <option value="lower">{t('adjust_lower')}</option>
                </select>
                <div>
                  <label htmlFor="pf-adjustment" className="sr-only">{t('field_adjustment_value')}</label>
                  <Input id="pf-adjustment" className="text-right num" inputMode="decimal" autoComplete="off" value={values.adjustment} onChange={set('adjustment')} {...describedBy('pf-adjustment', adjustError)} />
                </div>
                <div>
                  <label htmlFor="pf-unit" className="sr-only">{t('field_adjustment_unit')}</label>
                  <select id="pf-unit" className={selectClass} value={values.unit} onChange={event => setValues(v => ({ ...v, unit: event.target.value as 'percent' | 'amount' }))}>
                    <option value="percent">%</option>
                    <option value="amount">{props.currency}</option>
                  </select>
                </div>
              </div>
              {adjustError
                ? (
                    <p
                      id="pf-adjustment-error"
                      className="text-xs text-destructive"
                    >
                      {adjustError}
                    </p>
                  )
                : <p className="text-xs text-muted-foreground">{t('adjust_hint')}</p>}
            </div>
          )}
        </fieldset>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={active.pending}>
          {cells > 0
            ? t(values.mode === 'lock' ? 'submit_lock' : values.mode === 'unlock' ? 'submit_unlock' : 'submit_prices', { count: cells })
            : t('submit')}
        </Button>
        {active.message && (
          <p
            role="alert"
            className="w-full text-sm text-destructive"
          >
            {active.message}
          </p>
        )}
      </div>
    </form>
  );
}
