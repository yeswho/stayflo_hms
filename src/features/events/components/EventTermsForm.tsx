'use client';

import type { AmountKind } from '../model';
import type { EventFormOptions } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { CONTROL, withUnit } from '@/components/form/settingRowProps';
import { RowControl, RowGroup, SettingRow } from '@/components/form/SettingRows';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { bpsToPercent } from '@/utils/money';
import { EventSettingsInput } from '../model';

const number = 'w-28 text-right num';

/**
 * The property's event terms (Unit 14.3, FR-27.3): how much the front desk may discount without a manager,
 * how many days before an event cancelling stops being free, and the cancellation fee a new event starts
 * with. Each event can change its own free date and fee.
 */
export function EventTermsForm(props: { property: PropertyRef; terms: EventFormOptions['terms']; currency: string; save: PropertyAction | null }) {
  const t = useTranslations('Venues');
  const router = useRouter();
  const [values, setValues] = useState(() => ({
    discountLimit: bpsToPercent(props.terms.discountLimitBps),
    freeCancelDays: String(props.terms.freeCancelDays),
    feeKind: props.terms.cancelFee.kind,
    feeValue: props.terms.cancelFee.value,
  }));
  const [saved, setSaved] = useState(false);
  const form = useActionForm(EventSettingsInput, input => props.save!({ ...props.property, idempotencyKey: crypto.randomUUID(), input }), () => {
    setSaved(true);
    router.refresh();
  }, {
    explain: field => (field === 'discountLimit' ? t('error_limit') : field === 'freeCancelDays' ? t('error_free_days') : field === 'cancelFee.value' ? t('error_fee') : undefined),
  });
  const err = form.fieldErrors;
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setSaved(false);
    setValues(v => ({ ...v, [key]: event.target.value }));
  };
  const readOnly = props.save === null;

  return (
    <section aria-labelledby="event-terms" className="mt-12 max-w-2xl space-y-3">
      <div>
        <h2 id="event-terms" className="text-base font-semibold">{t('terms_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('terms_description')}</p>
      </div>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          form.submit({
            discountLimit: values.discountLimit,
            freeCancelDays: values.freeCancelDays.trim() === '' ? Number.NaN : Number(values.freeCancelDays),
            cancelFee: { kind: values.feeKind, value: values.feeValue },
          });
        }}
      >
        <fieldset disabled={readOnly} className="min-w-0">
          <RowGroup>
            <SettingRow id="t-limit" label={t('field_limit')} hint={t('limit_hint')} error={err.discountLimit}>
              <RowControl id="t-limit" unit="%">
                <Input id="t-limit" {...withUnit('t-limit')} className={number} inputMode="decimal" value={values.discountLimit} onChange={set('discountLimit')} {...describedBy('t-limit', err.discountLimit, true)} />
              </RowControl>
            </SettingRow>
            <SettingRow id="t-days" label={t('field_free_days')} hint={t('free_days_hint')} error={err.freeCancelDays}>
              <RowControl id="t-days" unit={t('unit_days')}>
                <Input id="t-days" {...withUnit('t-days')} className={number} type="number" inputMode="numeric" min={0} max={365} value={values.freeCancelDays} onChange={set('freeCancelDays')} {...describedBy('t-days', err.freeCancelDays, true)} />
              </RowControl>
            </SettingRow>
            <SettingRow id="t-fee-kind" label={t('field_fee')} hint={t('fee_hint')}>
              <select id="t-fee-kind" className={cn(selectClass, CONTROL)} value={values.feeKind} onChange={event => setValues(v => ({ ...v, feeKind: event.target.value as AmountKind }))} aria-describedby="t-fee-kind-hint">
                <option value="percent">{t('fee_percent')}</option>
                <option value="amount">{t('fee_fixed')}</option>
              </select>
            </SettingRow>
            <SettingRow id="t-fee" label={values.feeKind === 'percent' ? t('field_fee_percent') : t('field_fee_amount')} error={err['cancelFee.value']}>
              <RowControl id="t-fee" unit={values.feeKind === 'percent' ? '%' : props.currency}>
                <Input id="t-fee" {...withUnit('t-fee')} className={number} inputMode="decimal" value={values.feeValue} onChange={set('feeValue')} {...describedBy('t-fee', err['cancelFee.value'])} />
              </RowControl>
            </SettingRow>
          </RowGroup>
          {!readOnly && (
            <div className="mt-4">
              <Button type="submit" pending={form.pending}>{t('terms_save')}</Button>
            </div>
          )}
        </fieldset>
        <p
          role="status"
          className={saved && !form.message
            ? 'mt-2 text-sm'
            : `sr-only`}
        >
          {saved && !form.message ? t('terms_saved') : ''}
        </p>
        {form.message && (
          <p
            role="alert"
            className="mt-2 text-sm text-destructive"
          >
            {form.message}
          </p>
        )}
      </form>
    </section>
  );
}
