'use client';

import type { ExpensesView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { Camera, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { cn } from '@/utils/Helpers';
import { formatMoney, minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { vatIncluded } from '../bills';
import { RecordExpenseInput } from '../model';
import { accountsMessage } from './messages';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
export type RequestReceiptUpload = (propertySlug: string, input: { contentType: string; bytes: number }) => Promise<{ key: string; url: string } | null>;

const METHODS = ['cash', 'bank', 'other'] as const;
const RECEIPT_TYPES = 'image/jpeg,image/png,image/webp,image/heic,application/pdf';
const RECEIPT_MAX_BYTES = 10 * 1024 * 1024;

function minorOrNull(value: string, currency: string): bigint | null {
  try {
    return value.trim() === '' ? null : toMinor(value.trim(), currency);
  } catch {
    return null;
  }
}

/** A chip or segment: a native radio (arrow keys move between them), drawn as a pressed button when chosen. */
const chip = `
  relative inline-flex min-h-9 cursor-pointer items-center rounded-md border
  bg-card px-3 text-sm select-none
  hover:bg-accent
  has-checked:border-primary has-checked:bg-primary
  has-checked:text-primary-foreground
  has-focus-visible:ring-2 has-focus-visible:ring-ring
  has-focus-visible:ring-offset-1
`;

/**
 * The desk's quick expense (Unit 15.2, FR-28.2) in a side sheet: the amount first, a category, how it was
 * paid and who was paid, then what's optional (VAT on a bill with the payee's PAN, a reference, a note, a
 * photo of the receipt from the phone's camera). Above the approval limit it says so before it's sent.
 */
export function ExpenseForm(props: {
  view: Pick<ExpensesView, 'categories' | 'vendors' | 'limitMinor' | 'vatBps' | 'events'>;
  currency: string;
  /** Whoever may approve records above the limit without waiting. */
  canApprove: boolean;
  property: { propertySlug: string; propertyId: string };
  record: PropertyAction;
  /** Null when receipts can't be stored (no storage set up). */
  requestUpload: RequestReceiptUpload | null;
  submissionKey: string;
  onDone: (result: { totalMinor: string; needsApproval: boolean }) => void;
}) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const taxIdKind = useTaxIdKind();
  const [values, setValues] = useState({ total: '', description: '', categoryId: '', method: 'cash' as (typeof METHODS)[number], vendorId: '', payee: '', payeeTaxId: '', reference: '', note: '', eventId: '' });
  const [vat, setVat] = useState({ on: false, value: '', touched: false });
  const [receipt, setReceipt] = useState<{ key: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const set = (patch: Partial<typeof values>) => setValues(v => ({ ...v, ...patch }));
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const vendor = props.view.vendors.find(v => v.id === values.vendorId) ?? null;
  const total = minorOrNull(values.total, props.currency);
  // VAT is possible with the payee's tax ID: a VAT-registered vendor's, or one typed for someone else
  const vatPossible = vendor ? vendor.vatRegistered && vendor.taxId !== null : true;
  const suggested = total !== null && props.view.vatBps !== null ? toDecimalString(vatIncluded(total, props.view.vatBps), props.currency) : '';
  const vatValue = !vat.on || !vatPossible ? '0' : vat.touched ? vat.value : suggested || '0';
  const waits = !props.canApprove && total !== null && total > BigInt(props.view.limitMinor);
  const form = useActionForm(
    RecordExpenseInput,
    input => props.record({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone(result.data as { totalMinor: string; needsApproval: boolean }),
    {
      explain: (field, reason) => ({
        total: reason === 'decimals' ? tp('error_decimals', { currency: props.currency, digits: minorDigits(props.currency) }) : t('error_total'),
        vat: reason === 'not_registered' ? t('error_vat_vendor') : reason === 'off_rate' ? tp('error_vat_off_rate') : reason === 'over_amount' ? t('error_vat_over') : tp('error_vat'),
        description: t('error_description'),
        categoryId: t('error_category'),
        vendorId: t('error_vendor'),
        payeeTaxId: reason === 'required_for_vat' ? t('error_pan_for_vat', { kind: taxIdKind }) : tp('error_tax_id', { kind: taxIdKind }),
        reference: reason === 'required' ? t('error_reference_bank') : tp('error_reference'),
        receiptKey: t('error_receipt'),
        payee: t('error_payee'),
        note: t('error_note'),
        eventId: t('error_event'),
      } as Record<string, string>)[field],
      detailKeys: ['accounts'],
      summary: fieldErrors => accountsMessage(fieldErrors.accounts, tp),
    },
  );
  const err = form.fieldErrors;

  const upload = async (file: File | undefined) => {
    if (!file || !props.requestUpload) {
      return;
    }
    setUploadError(null);
    if (file.size > RECEIPT_MAX_BYTES || !RECEIPT_TYPES.split(',').includes(file.type)) {
      setUploadError(t('receipt_wrong_file'));
      return;
    }
    setUploading(true);
    const target = await props.requestUpload(props.property.propertySlug, { contentType: file.type, bytes: file.size });
    const sent = target && (await fetch(target.url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null))?.ok;
    setUploading(false);
    if (target && sent) {
      setReceipt({ key: target.key, name: file.name });
    } else {
      setUploadError(t('receipt_failed'));
    }
  };

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          description: values.description,
          categoryId: values.categoryId,
          total: values.total,
          vat: vatValue,
          method: values.method,
          vendorId: values.vendorId || null,
          payee: vendor ? '' : values.payee,
          payeeTaxId: vendor ? '' : values.payeeTaxId,
          reference: values.reference,
          note: values.note,
          receiptKey: receipt?.key ?? null,
          eventId: values.eventId || null,
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('record_title')}</SheetTitle>
        <SheetDescription>{t('record_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Field id="x-total" label={t('total', { currency: props.currency })} hint={t('total_hint')} error={err.total} required>
          <Input
            id="x-total"
            inputMode="decimal"
            autoComplete="off"
            // The desk opens this to type a figure: it starts there
            autoFocus
            className="h-12 num text-2xl font-semibold"
            value={values.total}
            aria-required="true"
            onChange={event => set({ total: event.target.value })}
            {...describedBy('x-total', err.total, true)}
          />
        </Field>

        <Field id="x-description" label={t('description')} hint={t('description_hint')} error={err.description} required>
          <Input
            id="x-description"
            autoComplete="off"
            maxLength={120}
            value={values.description}
            aria-required="true"
            onChange={event => set({ description: event.target.value })}
            {...describedBy('x-description', err.description, true)}
          />
        </Field>

        <fieldset className="space-y-2" aria-describedby={err.categoryId ? 'x-category-error' : undefined}>
          <legend className="mb-2 text-sm font-medium">
            {t('category')}
            <span aria-hidden="true" className="ml-0.5 text-destructive">*</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {props.view.categories.map(c => (
              <label key={c.id} className={chip}>
                <input type="radio" name="x-category" className="sr-only" value={c.id} checked={values.categoryId === c.id} onChange={() => set({ categoryId: c.id })} />
                {locale === 'ne' && c.nameNe ? c.nameNe : c.name}
              </label>
            ))}
          </div>
          {err.categoryId && (
            <p
              id="x-category-error"
              className="text-xs text-destructive"
            >
              {err.categoryId}
            </p>
          )}
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('method')}</legend>
          <div className="inline-flex flex-wrap gap-2">
            {METHODS.map(m => (
              <label key={m} className={chip}>
                <input type="radio" name="x-method" className="sr-only" value={m} checked={values.method === m} onChange={() => set({ method: m })} />
                {tp(`method_${m}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-4 border-t pt-4">
          {props.view.vendors.length > 0 && (
            <Field id="x-vendor" label={t('paid_to')} hint={t('paid_to_hint')} error={err.vendorId}>
              <select id="x-vendor" className={selectClass} value={values.vendorId} onChange={event => set({ vendorId: event.target.value })} {...describedBy('x-vendor', err.vendorId, true)}>
                <option value="">{t('someone_else')}</option>
                {props.view.vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </Field>
          )}
          {!vendor && (
            <Field id="x-payee" label={t('payee')} hint={t('payee_hint')} error={err.payee}>
              <Input id="x-payee" autoComplete="off" value={values.payee} onChange={event => set({ payee: event.target.value })} {...describedBy('x-payee', err.payee, true)} />
            </Field>
          )}
          <Field
            id="x-reference"
            label={tp('reference')}
            hint={values.method === 'bank' ? tp('reference_hint_bank') : t('reference_hint')}
            error={err.reference}
            required={values.method === 'bank'}
          >
            <Input id="x-reference" className="num" autoComplete="off" value={values.reference} aria-required={values.method === 'bank'} onChange={event => set({ reference: event.target.value })} {...describedBy('x-reference', err.reference, true)} />
          </Field>
        </div>

        <div className="space-y-3 border-t pt-4">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={vat.on && vatPossible}
              disabled={!vatPossible}
              aria-describedby="x-vat-on-hint"
              onChange={event => setVat(v => ({ ...v, on: event.target.checked }))}
            />
            {t('vat_on')}
          </label>
          <p id="x-vat-on-hint" className="-mt-2 text-xs text-muted-foreground">
            {vatPossible ? t('vat_on_hint', { kind: taxIdKind }) : t('vat_vendor_not_registered')}
          </p>
          {vat.on && vatPossible && (
            <div className="
              grid gap-4
              sm:grid-cols-2
            "
            >
              <Field id="x-vat" label={tp('vat')} hint={t('vat_hint')} error={err.vat}>
                <Input id="x-vat" inputMode="decimal" className="num" value={vat.touched ? vat.value : suggested} onChange={event => setVat({ on: true, value: event.target.value, touched: true })} {...describedBy('x-vat', err.vat, true)} />
              </Field>
              {!vendor && (
                <Field id="x-pan" label={tp('tax_id', { kind: taxIdKind })} error={err.payeeTaxId} required>
                  <Input id="x-pan" inputMode="numeric" className="num" autoComplete="off" value={values.payeeTaxId} aria-required="true" onChange={event => set({ payeeTaxId: event.target.value })} {...describedBy('x-pan', err.payeeTaxId)} />
                </Field>
              )}
            </div>
          )}
          {!vat.on && !vendor && err.payeeTaxId && (
            <p className="text-xs text-destructive">
              {err.payeeTaxId}
            </p>
          )}
        </div>

        <div className="space-y-4 border-t pt-4">
          {props.requestUpload && (
            <Field id="x-receipt" label={t('receipt')} hint={uploading ? t('receipt_uploading') : t('receipt_hint')} error={uploadError ?? err.receiptKey}>
              {receipt
                ? (
                    <div className="
                      flex items-center justify-between gap-2 rounded-md border
                      px-3 py-2 text-sm
                    "
                    >
                      <span className="truncate">{receipt.name}</span>
                      <Button type="button" size="icon" variant="ghost" aria-label={t('receipt_remove', { name: receipt.name })} onClick={() => setReceipt(null)}>
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                  )
                : (
                    <label
                      htmlFor="x-receipt"
                      className={cn(`
                        flex min-h-10 cursor-pointer items-center gap-2
                        rounded-md border border-dashed px-3 text-sm
                        text-muted-foreground
                        hover:bg-accent hover:text-foreground
                        has-focus-visible:ring-2 has-focus-visible:ring-ring
                      `, uploading && 'pointer-events-none opacity-60')}
                    >
                      <Camera aria-hidden="true" className="size-4" />
                      {t('receipt_take')}
                      <input
                        id="x-receipt"
                        type="file"
                        accept={RECEIPT_TYPES}
                        // A phone opens its back camera; a desktop picks a file
                        capture="environment"
                        className="sr-only"
                        disabled={uploading}
                        onChange={(event) => {
                          void upload(event.target.files?.[0]);
                          event.target.value = '';
                        }}
                        {...describedBy('x-receipt', uploadError ?? err.receiptKey, true)}
                      />
                    </label>
                  )}
            </Field>
          )}
          <Field id="x-note" label={tp('note')} error={err.note}>
            <Input id="x-note" value={values.note} onChange={event => set({ note: event.target.value })} {...describedBy('x-note', err.note)} />
          </Field>
          {props.view.events.length > 0 && (
            <Field id="x-event" label={t('field_event')} hint={t('event_hint')} error={err.eventId}>
              <select id="x-event" className={selectClass} value={values.eventId} onChange={event => set({ eventId: event.target.value })} {...describedBy('x-event', err.eventId, true)}>
                <option value="">{t('no_event')}</option>
                {props.view.events.map(e => <option key={e.id} value={e.id}>{t('event_option', { no: e.eventNo, name: e.name, date: formatAd(e.firstDay, locale) })}</option>)}
              </select>
            </Field>
          )}
        </div>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {waits && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('waits_notice', { limit: money(BigInt(props.view.limitMinor)) })}
          </p>
        )}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={uploading}>
          {form.pending ? tp('saving') : waits ? t('send_for_approval') : t('record')}
        </Button>
      </SheetFooter>
    </form>
  );
}
