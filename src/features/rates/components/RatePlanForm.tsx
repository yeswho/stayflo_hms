'use client';

import type { RatePlanRow } from './types';
import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/Helpers';
import { CreateRatePlanInput, MEAL_PLANS } from '../model';

type Kind = 'base' | 'percent' | 'amount';
type FeeType = 'first_night' | 'full_stay' | 'percent' | 'amount';

/** Native radios and checkboxes in ink, with the same visible focus ring as the other controls. */
const radio = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** The editable values, as typed: an adjustment is a direction plus an unsigned figure. */
function initialValues(plan: RatePlanRow | undefined, firstParent: string) {
  const pricing = plan?.pricing ?? { kind: 'base' as const };
  const signed = pricing.kind === 'percent' ? pricing.percent : pricing.kind === 'amount' ? pricing.amount : '';
  const policy = plan?.cancellationPolicy ?? { type: 'free_until' as const, before: { value: 1, unit: 'days' as const }, fee: { type: 'first_night' as const } };
  const fee = policy.type === 'free_until' ? policy.fee : { type: 'first_night' as const };
  return {
    code: plan?.code ?? '',
    name: plan?.name ?? '',
    mealPlan: plan?.mealPlan ?? 'EP',
    taxInclusive: plan?.taxInclusive ?? false,
    bookableOnline: plan?.bookableOnline ?? false,
    isPrivate: plan?.isPrivate ?? false,
    sort: String(plan?.sort ?? 0),
    kind: pricing.kind as Kind,
    parentId: pricing.kind === 'base' ? firstParent : pricing.parentId,
    // A new plan starts as a discount, the usual case (non-refundable, corporate)
    direction: signed === '' || signed.startsWith('-') ? 'lower' : 'higher',
    adjustment: signed.replace(/^[-+]/, ''),
    refundable: policy.type === 'free_until',
    beforeValue: String(policy.type === 'free_until' ? policy.before.value : 1),
    beforeUnit: policy.type === 'free_until' ? policy.before.unit : 'days',
    feeType: fee.type as FeeType,
    feeValue: fee.type === 'percent' ? fee.percent : fee.type === 'amount' ? fee.amount : '',
  };
}

/** Create (no `initial`) or edit a rate plan (FR-4.1). */
export function RatePlanForm(props: {
  initial?: RatePlanRow;
  /** Active base plans other than this one: the plans it may follow. */
  parents: { id: string; code: string; name: string }[];
  /** Other plans follow this one, so it must stay a base plan. */
  hasChildren: boolean;
  currency: string;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('RatePlansPage');
  const [values, setValues] = useState(() => initialValues(props.initial, props.parents[0]?.id ?? ''));
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));
  const canDerive = !props.hasChildren && props.parents.length > 0;
  const meals = { EP: t('meal_EP'), CP: t('meal_CP'), MAP: t('meal_MAP'), AP: t('meal_AP') };

  const explain: ExplainField = (field, reason) => {
    const messages: Record<string, string> = {
      taken: t('error_code_taken'),
      parent_derived: t('error_parent_derived'),
      parent_inactive: t('error_parent_inactive'),
      parent_missing: t('error_parent_missing'),
      parent_self: t('error_parent_self'),
      has_children: t('error_has_children'),
      decimals: t('error_decimals', { currency: props.currency }),
    };
    if (reason) {
      return messages[reason];
    }
    const invalid: Record<string, string> = {
      'code': t('invalid_code'),
      'name': t('invalid_name'),
      'sort': t('invalid_sort'),
      'pricing.parentId': t('invalid_parent'),
      'pricing.percent': t('invalid_percent'),
      'pricing.amount': t('invalid_amount'),
      'cancellationPolicy.before.value': t('invalid_before'),
      'cancellationPolicy.fee.percent': t('invalid_fee_percent'),
      'cancellationPolicy.fee.amount': t('invalid_amount'),
    };
    return invalid[field];
  };
  const form = useActionForm(CreateRatePlanInput, input => props.onSubmit(input), props.onSaved, { explain });
  const errors = form.fieldErrors;
  const err = (...fields: string[]) => fields.map(field => errors[field]).find(Boolean);
  const adjustmentError = err('pricing.percent', 'pricing.amount', 'amount');
  const feeError = err('cancellationPolicy.fee.percent', 'cancellationPolicy.fee.amount', 'feeAmount');

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const signed = `${values.direction === 'lower' ? '-' : ''}${values.adjustment.trim()}`;
    const pricing = values.kind === 'base'
      ? { kind: 'base' }
      : values.kind === 'percent'
        ? { kind: 'percent', parentId: values.parentId, percent: signed }
        : { kind: 'amount', parentId: values.parentId, amount: signed };
    const fee = values.feeType === 'percent'
      ? { type: 'percent', percent: values.feeValue }
      : values.feeType === 'amount' ? { type: 'amount', amount: values.feeValue } : { type: values.feeType };
    form.submit({
      code: values.code,
      name: values.name,
      mealPlan: values.mealPlan,
      taxInclusive: values.taxInclusive,
      bookableOnline: values.bookableOnline,
      isPrivate: values.isPrivate,
      sort: /^\d+$/.test(values.sort) ? Number.parseInt(values.sort, 10) : Number.NaN,
      pricing,
      cancellationPolicy: values.refundable
        ? { type: 'free_until', before: { value: /^\d+$/.test(values.beforeValue) ? Number.parseInt(values.beforeValue, 10) : Number.NaN, unit: values.beforeUnit }, fee }
        : { type: 'non_refundable' },
    });
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-5">
        <div className="grid grid-cols-[7rem_1fr] gap-3">
          <Field id="rp-code" label={t('field_code')} error={err('code')}>
            <Input
              id="rp-code"
              className="num uppercase"
              autoFocus
              autoComplete="off"
              maxLength={10}
              value={values.code}
              onChange={set('code')}
              {...describedBy('rp-code', err('code'))}
            />
          </Field>
          <Field id="rp-name" label={t('field_name')} error={err('name')}>
            <Input id="rp-name" autoComplete="off" maxLength={80} value={values.name} onChange={set('name')} {...describedBy('rp-name', err('name'))} />
          </Field>
        </div>

        <fieldset className="space-y-3" aria-describedby={err('pricing') ? 'rp-pricing-error' : !canDerive ? 'rp-pricing-hint' : undefined}>
          <legend className="mb-3 text-sm font-medium">{t('field_pricing')}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="rp-kind"
              className={`
                mt-0.5
                ${radio}
              `}
              checked={values.kind === 'base'}
              onChange={() => setValues(v => ({ ...v, kind: 'base' }))}
            />
            <span>
              {t('pricing_base')}
              <span className="block text-xs text-muted-foreground">{t('pricing_base_hint')}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="rp-kind"
              className={`
                mt-0.5
                ${radio}
              `}
              disabled={!canDerive}
              checked={values.kind !== 'base'}
              onChange={() => setValues(v => ({ ...v, kind: 'percent' }))}
            />
            <span>
              {t('pricing_derived')}
              <span className="block text-xs text-muted-foreground">{t('pricing_derived_hint')}</span>
            </span>
          </label>
          {err('pricing')
            ? <p id="rp-pricing-error" className="text-xs text-destructive">{err('pricing')}</p>
            : !canDerive && (
                <p
                  id="rp-pricing-hint"
                  className="text-xs text-muted-foreground"
                >
                  {props.hasChildren ? t('pricing_locked_children') : t('pricing_no_parent')}
                </p>
              )}

          {values.kind !== 'base' && (
            <div className="space-y-3 border-l pl-4">
              <Field id="rp-parent" label={t('field_parent')} error={err('pricing.parentId', 'parentId')}>
                <select id="rp-parent" className={selectClass} value={values.parentId} onChange={set('parentId')} {...describedBy('rp-parent', err('pricing.parentId', 'parentId'))}>
                  {props.parents.map(parent => <option key={parent.id} value={parent.id}>{`${parent.code} · ${parent.name}`}</option>)}
                </select>
              </Field>
              <div className="grid grid-cols-[1fr_6rem_5.5rem] items-end gap-2">
                <Field id="rp-direction" label={t('field_adjustment')}>
                  <select id="rp-direction" className={selectClass} value={values.direction} onChange={set('direction')}>
                    <option value="lower">{t('adjust_lower')}</option>
                    <option value="higher">{t('adjust_higher')}</option>
                  </select>
                </Field>
                <div>
                  <label htmlFor="rp-adjustment" className="sr-only">{t('field_adjustment_value')}</label>
                  <Input
                    id="rp-adjustment"
                    className="text-right num"
                    inputMode="decimal"
                    autoComplete="off"
                    value={values.adjustment}
                    onChange={set('adjustment')}
                    {...describedBy('rp-adjustment', adjustmentError)}
                  />
                </div>
                <div>
                  <label htmlFor="rp-unit" className="sr-only">{t('field_adjustment_unit')}</label>
                  <select id="rp-unit" className={selectClass} value={values.kind} onChange={set('kind')}>
                    <option value="percent">%</option>
                    <option value="amount">{props.currency}</option>
                  </select>
                </div>
              </div>
              {adjustmentError && (
                <p
                  id="rp-adjustment-error"
                  className="text-xs text-destructive"
                >
                  {adjustmentError}
                </p>
              )}
            </div>
          )}
        </fieldset>

        <Field id="rp-meal" label={t('field_meal_plan')}>
          <select id="rp-meal" className={selectClass} value={values.mealPlan} onChange={set('mealPlan')}>
            {MEAL_PLANS.map(meal => <option key={meal} value={meal}>{meals[meal]}</option>)}
          </select>
        </Field>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className={`
              mt-0.5
              ${radio}
            `}
            checked={values.taxInclusive}
            onChange={event => setValues(v => ({ ...v, taxInclusive: event.target.checked }))}
          />
          <span>
            {t('field_tax_inclusive')}
            <span className="block text-xs text-muted-foreground">{t('tax_inclusive_hint')}</span>
          </span>
        </label>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className={`
              mt-0.5
              ${radio}
            `}
            checked={values.bookableOnline}
            disabled={values.isPrivate}
            onChange={event => setValues(v => ({ ...v, bookableOnline: event.target.checked }))}
          />
          <span className={cn(values.isPrivate && 'text-muted-foreground')}>
            {t('field_bookable_online')}
            <span className="block text-xs text-muted-foreground">{t('bookable_online_hint')}</span>
          </span>
        </label>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className={`
              mt-0.5
              ${radio}
            `}
            checked={values.isPrivate}
            onChange={event => setValues(v => ({ ...v, isPrivate: event.target.checked, bookableOnline: event.target.checked ? false : v.bookableOnline }))}
          />
          <span>
            {t('field_private')}
            <span className="block text-xs text-muted-foreground">{t('private_hint')}</span>
          </span>
        </label>

        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium">{t('field_cancellation')}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="rp-refund" className={radio} checked={values.refundable} onChange={() => setValues(v => ({ ...v, refundable: true }))} />
            {t('policy_free_until')}
          </label>
          {values.refundable && (
            <div className="space-y-4 border-l pl-4">
              <div className="space-y-1.5">
                <label htmlFor="rp-before" className="text-sm font-medium">{t('field_before')}</label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    id="rp-before"
                    className="w-20 text-right num"
                    inputMode="numeric"
                    value={values.beforeValue}
                    onChange={set('beforeValue')}
                    {...describedBy('rp-before', err('cancellationPolicy.before.value'))}
                  />
                  <label htmlFor="rp-before-unit" className="sr-only">{t('field_before_unit')}</label>
                  <select
                    id="rp-before-unit"
                    className={cn(selectClass, 'w-28')}
                    value={values.beforeUnit}
                    onChange={set('beforeUnit')}
                  >
                    <option value="days">{t('unit_days')}</option>
                    <option value="hours">{t('unit_hours')}</option>
                  </select>
                  <span className="text-sm text-muted-foreground">{t('before_arrival')}</span>
                </div>
                {err('cancellationPolicy.before.value') && (
                  <p
                    id="rp-before-error"
                    className="text-xs text-destructive"
                  >
                    {err('cancellationPolicy.before.value')}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="rp-fee" className="text-sm font-medium">{t('field_fee')}</label>
                <div className="flex items-center gap-2">
                  <select id="rp-fee" className={selectClass} value={values.feeType} onChange={set('feeType')}>
                    <option value="first_night">{t('fee_first_night')}</option>
                    <option value="full_stay">{t('fee_full_stay')}</option>
                    <option value="percent">{t('fee_percent')}</option>
                    <option value="amount">{t('fee_amount', { currency: props.currency })}</option>
                  </select>
                  {(values.feeType === 'percent' || values.feeType === 'amount') && (
                    <>
                      <label htmlFor="rp-fee-value" className="sr-only">{values.feeType === 'percent' ? t('fee_percent') : t('fee_amount', { currency: props.currency })}</label>
                      <Input
                        id="rp-fee-value"
                        className="w-28 shrink-0 text-right num"
                        inputMode="decimal"
                        autoComplete="off"
                        value={values.feeValue}
                        onChange={set('feeValue')}
                        {...describedBy('rp-fee-value', feeError)}
                      />
                    </>
                  )}
                </div>
                {feeError && (
                  <p
                    id="rp-fee-value-error"
                    className="text-xs text-destructive"
                  >
                    {feeError}
                  </p>
                )}
              </div>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" name="rp-refund" className={radio} checked={!values.refundable} onChange={() => setValues(v => ({ ...v, refundable: false }))} />
            {t('policy_non_refundable')}
          </label>
        </fieldset>

        <Field id="rp-sort" label={t('field_sort')} hint={t('sort_hint')} error={err('sort')}>
          <Input id="rp-sort" className="w-28 num" inputMode="numeric" value={values.sort} onChange={set('sort')} {...describedBy('rp-sort', err('sort'), true)} />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={form.pending}>{props.initial ? t('save') : t('create')}</Button>
        {props.footer}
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
