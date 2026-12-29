'use client';

import type { CompanyAccountRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { TAX_ID_INPUT } from '@/utils/markets';
import { bpsToPercent, toDecimalString } from '@/utils/money';
import { withTaxIdCheck } from '@/utils/taxIdField';
import { SaveCompanyAccountInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** A company account's details (Unit 11.3), new (`account` null) or changed, in a side sheet. */
export function AccountForm(props: {
  account: CompanyAccountRow | null;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('CityLedger');
  const taxIdKind = useTaxIdKind();
  const a = props.account;
  const [values, setValues] = useState(() => ({
    name: a?.name ?? '',
    taxId: a?.taxId ?? '',
    email: a?.email ?? '',
    contactName: a?.contactName ?? '',
    address: a?.address ?? '',
    creditLimit: a?.creditLimitMinor ? toDecimalString(BigInt(a.creditLimitMinor), props.currency) : '',
    paymentTermsDays: String(a?.paymentTermsDays ?? 30),
    isActive: a?.isActive ?? true,
    kind: a?.kind === 'agency' ? 'agency' as const : 'company' as const,
    commission: a?.commissionBps ? bpsToPercent(a.commissionBps) : '',
  }));
  // An OTA's account stays one: its bookings find it by name
  const ota = a?.kind === 'ota';
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues(v => ({ ...v, [key]: event.target.value }));
  const form = useActionForm(
    withTaxIdCheck(SaveCompanyAccountInput, 'taxId', taxIdKind),
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { id: string }).id),
    {
      explain: (field, reason) => ({
        name: reason === 'taken' ? t('error_name_taken') : t('error_name'),
        taxId: t('error_tax_id', { kind: taxIdKind }),
        email: t('error_email'),
        creditLimit: t('error_amount'),
        paymentTermsDays: t('error_terms'),
        commission: t('error_commission'),
      } as Record<string, string>)[field],
    },
  );
  const err = form.fieldErrors;
  const terms = Number.parseInt(values.paymentTermsDays, 10);

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, id: a?.id ?? null, paymentTermsDays: Number.isNaN(terms) ? -1 : terms, commission: values.kind === 'agency' ? values.commission : '' });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{a ? t('edit_title') : t('new_title')}</SheetTitle>
        <SheetDescription>{t('form_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="ca-name" label={t('name')} error={err.name} required>
          <Input id="ca-name" value={values.name} onChange={set('name')} aria-required="true" autoComplete="organization" {...describedBy('ca-name', err.name)} />
        </Field>
        {!ota && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">{t('kind')}</legend>
            {(['company', 'agency'] as const).map(kind => (
              <label key={kind} className="flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="ca-kind"
                  className={`
                    mt-0.5
                    ${check}
                  `}
                  checked={values.kind === kind}
                  onChange={() => setValues(v => ({ ...v, kind }))}
                />
                <span>
                  {t(`kind_${kind}`)}
                  <span className="block text-xs text-muted-foreground">{t(`kind_${kind}_hint`)}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {values.kind === 'agency' && !ota && (
          <Field id="ca-commission" label={t('commission')} hint={t('commission_hint')} error={err.commission}>
            <div className="flex items-center gap-2">
              <Input id="ca-commission" inputMode="decimal" className="w-24 num" value={values.commission} onChange={set('commission')} {...describedBy('ca-commission', err.commission, true)} />
              <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
            </div>
          </Field>
        )}
        <Field id="ca-tax" label={t('tax_id', { kind: taxIdKind })} hint={t('tax_id_hint', { kind: taxIdKind })} error={err.taxId}>
          <Input
            id="ca-tax"
            {...TAX_ID_INPUT[taxIdKind]}
            className="num uppercase"
            value={values.taxId}
            onChange={set('taxId')}
            {...describedBy('ca-tax', err.taxId, true)}
          />
        </Field>
        <div className="
          grid gap-4
          sm:grid-cols-2
        "
        >
          <Field id="ca-limit" label={t('credit_limit', { currency: props.currency })} hint={t('credit_limit_hint')} error={err.creditLimit}>
            <Input id="ca-limit" inputMode="decimal" className="num" value={values.creditLimit} onChange={set('creditLimit')} {...describedBy('ca-limit', err.creditLimit, true)} />
          </Field>
          <Field id="ca-terms" label={t('terms')} hint={t('terms_hint')} error={err.paymentTermsDays}>
            <Input id="ca-terms" inputMode="numeric" className="num" value={values.paymentTermsDays} onChange={set('paymentTermsDays')} {...describedBy('ca-terms', err.paymentTermsDays, true)} />
          </Field>
        </div>
        <Field id="ca-email" label={t('email')} hint={t('email_hint')} error={err.email}>
          <Input id="ca-email" type="email" autoComplete="email" value={values.email} onChange={set('email')} {...describedBy('ca-email', err.email, true)} />
        </Field>
        <Field id="ca-contact" label={t('contact')} error={err.contactName}>
          <Input id="ca-contact" autoComplete="name" value={values.contactName} onChange={set('contactName')} {...describedBy('ca-contact', err.contactName)} />
        </Field>
        <Field id="ca-address" label={t('address')} error={err.address}>
          <textarea id="ca-address" rows={2} className={textareaClass} value={values.address} onChange={set('address')} {...describedBy('ca-address', err.address)} />
        </Field>
        {a && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className={`
                mt-0.5
                ${check}
              `}
              checked={values.isActive}
              onChange={event => setValues(v => ({ ...v, isActive: event.target.checked }))}
            />
            <span>
              {t('active')}
              <span className="block text-xs text-muted-foreground">{t('active_hint')}</span>
            </span>
          </label>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : a ? t('save') : t('create')}</Button>
      </SheetFooter>
    </form>
  );
}
