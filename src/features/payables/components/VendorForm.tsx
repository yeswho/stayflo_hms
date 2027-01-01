'use client';

import type { LineAccountOption, VendorRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { TAX_ID_INPUT } from '@/utils/markets';
import { withTaxIdCheck } from '@/utils/taxIdField';
import { SaveVendorInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

const checkClass = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** A vendor's details (Unit 15.1), new (`vendor` null) or changed, in a side sheet. */
export function VendorForm(props: {
  vendor: VendorRow | null;
  accounts: LineAccountOption[];
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: (id: string) => void;
}) {
  const t = useTranslations('Payables');
  const taxIdKind = useTaxIdKind();
  const v = props.vendor;
  const [values, setValues] = useState(() => ({
    name: v?.name ?? '',
    taxId: v?.taxId ?? '',
    vatRegistered: v?.vatRegistered ?? false,
    contactName: v?.contactName ?? '',
    phone: v?.phone ?? '',
    email: v?.email ?? '',
    address: v?.address ?? '',
    paymentTermsDays: String(v?.paymentTermsDays ?? 30),
    defaultAccountId: v?.defaultAccountId ?? '',
    isActive: v?.isActive ?? true,
  }));
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValues(s => ({ ...s, [key]: event.target.value }));
  const form = useActionForm(
    withTaxIdCheck(SaveVendorInput, 'taxId', taxIdKind),
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { id: string }).id),
    {
      explain: (field, reason) => ({
        name: reason === 'taken' ? t('error_name_taken') : t('error_name'),
        taxId: reason === 'required_for_vat' ? t('error_tax_id_for_vat', { kind: taxIdKind }) : t('error_tax_id', { kind: taxIdKind }),
        phone: t('error_phone'),
        email: t('error_email'),
        paymentTermsDays: t('error_terms'),
        defaultAccountId: t('error_account'),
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
        form.submit({ ...values, id: v?.id ?? null, paymentTermsDays: Number.isNaN(terms) ? -1 : terms, defaultAccountId: values.defaultAccountId || null });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{v ? t('edit_vendor_title') : t('new_vendor_title')}</SheetTitle>
        <SheetDescription>{t('vendor_form_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="v-name" label={t('name')} error={err.name} required>
          <Input id="v-name" value={values.name} onChange={set('name')} aria-required="true" autoComplete="organization" {...describedBy('v-name', err.name)} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className={`
              mt-0.5
              ${checkClass}
            `}
            checked={values.vatRegistered}
            onChange={event => setValues(s => ({ ...s, vatRegistered: event.target.checked }))}
          />
          <span>
            {t('vat_registered')}
            <span className="block text-xs text-muted-foreground">{t('vat_registered_hint')}</span>
          </span>
        </label>
        <Field id="v-tax" label={t('tax_id', { kind: taxIdKind })} hint={values.vatRegistered ? t('tax_id_hint_vat', { kind: taxIdKind }) : t('tax_id_hint', { kind: taxIdKind })} error={err.taxId} required={values.vatRegistered}>
          <Input
            id="v-tax"
            {...TAX_ID_INPUT[taxIdKind]}
            className="num uppercase"
            value={values.taxId}
            aria-required={values.vatRegistered}
            onChange={set('taxId')}
            {...describedBy('v-tax', err.taxId, true)}
          />
        </Field>
        <div className="
          grid gap-4
          sm:grid-cols-2
        "
        >
          <Field id="v-terms" label={t('terms')} hint={t('terms_hint')} error={err.paymentTermsDays}>
            <Input id="v-terms" inputMode="numeric" className="num" value={values.paymentTermsDays} onChange={set('paymentTermsDays')} {...describedBy('v-terms', err.paymentTermsDays, true)} />
          </Field>
          <Field id="v-phone" label={t('phone')} error={err.phone}>
            <Input id="v-phone" type="tel" autoComplete="tel" className="num" value={values.phone} onChange={set('phone')} {...describedBy('v-phone', err.phone)} />
          </Field>
        </div>
        <Field id="v-account" label={t('default_account')} hint={t('default_account_hint')} error={err.defaultAccountId}>
          <select id="v-account" className={selectClass} value={values.defaultAccountId} onChange={set('defaultAccountId')} {...describedBy('v-account', err.defaultAccountId, true)}>
            <option value="">{t('default_account_none')}</option>
            {props.accounts.map(a => <option key={a.id} value={a.id}>{`${a.code} · ${a.name}`}</option>)}
          </select>
        </Field>
        <Field id="v-contact" label={t('contact')} error={err.contactName}>
          <Input id="v-contact" autoComplete="name" value={values.contactName} onChange={set('contactName')} {...describedBy('v-contact', err.contactName)} />
        </Field>
        <Field id="v-email" label={t('email')} error={err.email}>
          <Input id="v-email" type="email" autoComplete="email" value={values.email} onChange={set('email')} {...describedBy('v-email', err.email)} />
        </Field>
        <Field id="v-address" label={t('address')} error={err.address}>
          <textarea id="v-address" rows={2} className={textareaClass} value={values.address} onChange={set('address')} {...describedBy('v-address', err.address)} />
        </Field>
        {v && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className={`
                mt-0.5
                ${checkClass}
              `}
              checked={values.isActive}
              onChange={event => setValues(s => ({ ...s, isActive: event.target.checked }))}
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
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : v ? t('save') : t('create_vendor')}</Button>
      </SheetFooter>
    </form>
  );
}
