'use client';

import type { Bill } from '../eventBilling';
import type { AmountKind } from '../model';
import type { TermsDraft } from './drafts';
import { useLocale, useTranslations } from 'next-intl';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { Input } from '@/components/ui/input';
import { addDays } from '@/utils/BusinessDate';
import { bpsToPercent, formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { overDiscountLimit } from '../eventBilling';
import { DiscountFields } from './ChargesSection';

/**
 * The event's discount and its cancellation terms (Unit 14.3, FR-27.3), with what the event comes to before
 * tax as it is typed. Discounts above the property's front desk limit need a manager; the estimate with
 * service charge and VAT is on the page once saved.
 */
export function TermsSection(props: {
  terms: TermsDraft;
  preview: Bill;
  firstDay: string;
  defaults: { discountLimitBps: number; freeCancelDays: number };
  canDiscountMore: boolean;
  currency: string;
  errors: Record<string, string | undefined>;
  onChange: (terms: TermsDraft) => void;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const limit = bpsToPercent(props.defaults.discountLimitBps);
  const over = props.preview.discountMinor > 0n && overDiscountLimit(props.preview, props.defaults.discountLimitBps);
  const defaultFree = props.firstDay ? addDays(props.firstDay, -props.defaults.freeCancelDays) : '';
  const fee = props.terms.cancelFee;

  return (
    <section aria-labelledby="e-terms" className="space-y-3">
      <div>
        <h3 id="e-terms" className="text-base font-semibold">{t('section_terms')}</h3>
        <p className="text-sm text-muted-foreground">{t('terms_hint', { limit })}</p>
      </div>
      <div className="space-y-5 rounded-md border bg-card p-4">
        <DiscountFields id="e-discount" path="discount" value={props.terms.discount} currency={props.currency} errors={props.errors} onChange={discount => props.onChange({ ...props.terms, discount })} />

        <dl className="
          grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-t pt-3
          text-sm
        "
        >
          <dt className="text-muted-foreground">{t('preview_charges')}</dt>
          <dd className="text-right num">{money(props.preview.grossMinor)}</dd>
          {props.preview.discountMinor > 0n && (
            <>
              <dt className="text-muted-foreground">{t('preview_discounts')}</dt>
              <dd className="text-right num">{money(-props.preview.discountMinor)}</dd>
            </>
          )}
          <dt className="font-medium">{t('preview_before_tax')}</dt>
          <dd className="text-right num font-medium">{money(props.preview.netMinor)}</dd>
        </dl>
        {over && (
          <p role="status" className="text-sm text-signal-warn">
            {props.canDiscountMore ? t('over_limit_manager', { limit }) : t('over_limit_front_desk', { limit })}
          </p>
        )}

        <div className="flex flex-wrap items-end gap-3 border-t pt-4">
          <Field
            id="e-free-cancel"
            label={t('field_free_cancel')}
            hint={defaultFree ? t('free_cancel_hint', { days: props.defaults.freeCancelDays, date: formatAd(defaultFree, locale) }) : undefined}
            error={props.errors.freeCancelUntil}
            className="w-56 space-y-1.5"
          >
            <Input id="e-free-cancel" type="date" className="num" value={props.terms.freeCancelUntil} onChange={event => props.onChange({ ...props.terms, freeCancelUntil: event.target.value })} {...describedBy('e-free-cancel', props.errors.freeCancelUntil, Boolean(defaultFree))} />
          </Field>
          <Field
            id="e-fee-kind"
            label={t('field_cancel_fee')}
            className="w-44 space-y-1.5"
          >
            <select id="e-fee-kind" className={selectClass} value={fee.kind} onChange={event => props.onChange({ ...props.terms, cancelFee: { ...fee, kind: event.target.value as AmountKind } })}>
              <option value="percent">{t('fee_percent')}</option>
              <option value="amount">{t('discount_amount', { currency: props.currency })}</option>
            </select>
          </Field>
          <Field
            id="e-fee-value"
            label={fee.kind === 'percent' ? t('field_discount_percent') : t('field_discount_amount', { currency: props.currency })}
            error={props.errors['cancelFee.value']}
            className="w-28 space-y-1.5"
          >
            <Input id="e-fee-value" className="text-right num" inputMode="decimal" value={fee.value} onChange={event => props.onChange({ ...props.terms, cancelFee: { ...fee, value: event.target.value } })} {...describedBy('e-fee-value', props.errors['cancelFee.value'])} />
          </Field>
        </div>
      </div>
    </section>
  );
}
