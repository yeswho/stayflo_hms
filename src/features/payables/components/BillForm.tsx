'use client';

import type { BillFormOptions, VendorRow } from '../queries';
import type { RequestReceiptUpload } from './ExpenseForm';
import type { ActionCall, ActionResult } from '@/server/action';
import { Paperclip, Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { addDays } from '@/utils/BusinessDate';
import { formatMoney, minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { lineAmount, suggestedVat, toMilli } from '../bills';
import { RecordBillInput } from '../model';
import { accountsMessage } from './messages';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
/** `stockItemId` set: the line is stock received into `storeId` (Unit 15.4), charged to Inventory. */
type Line = { key: string; accountId: string; categoryId: string; stockItemId: string; storeId: string; eventId: string; description: string; quantity: string; unitPrice: string; vat: string; vatTouched: boolean };
type VendorChoice = Pick<VendorRow, 'id' | 'name' | 'vatRegistered' | 'paymentTermsDays' | 'defaultAccountId' | 'isActive'>;

/** Money typed so far, or null while it isn't a valid amount yet (the live totals skip it). */
function minorOrNull(value: string, currency: string): bigint | null {
  try {
    return value.trim() === '' ? null : toMinor(value.trim(), currency);
  } catch {
    return null;
  }
}

function milliOrNull(value: string): bigint | null {
  try {
    return value.trim() === '' ? null : toMilli(value);
  } catch {
    return null;
  }
}

/**
 * A vendor's bill (Unit 15.1) as its paper says, in a side sheet: the vendor, its bill number and date, and
 * lines of account, description, quantity and price. A VAT-registered vendor's lines fill their VAT from the
 * market's rate until it is typed over, so a paper bill's own rounding can be matched. The totals are the
 * same arithmetic the server saves.
 */
export function BillForm(props: {
  vendors: VendorChoice[];
  /** The vendor the bill is for, from its page; null to choose one. */
  vendorId: string | null;
  options: BillFormOptions;
  businessDate: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  record: PropertyAction;
  /** Null when photos can't be stored (no storage set up). */
  requestUpload?: RequestReceiptUpload | null;
  submissionKey: string;
  onDone: (totalMinor: string) => void;
}) {
  const t = useTranslations('Payables');
  const ts = useTranslations('Stores');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const stockUnit = (line: Line) => (line.stockItemId ? props.options.stockItems.find(i => i.id === line.stockItemId)?.unit ?? null : null);
  const active = props.vendors.filter(v => v.isActive || v.id === props.vendorId);
  const [vendorId, setVendorId] = useState(props.vendorId ?? active[0]?.id ?? '');
  const seller = active.find(v => v.id === vendorId) ?? null;
  const fallbackAccount = seller?.defaultAccountId ?? props.options.accounts[0]?.id ?? '';
  const blank = (accountId: string, categoryId = ''): Line => ({ key: crypto.randomUUID(), accountId, categoryId, stockItemId: '', storeId: '', eventId: '', description: '', quantity: '1', unitPrice: '', vat: '', vatTouched: false });
  const [head, setHead] = useState({ billNumber: '', billDate: props.businessDate, dueDate: '', note: '' });
  const [lines, setLines] = useState<Line[]>(() => [blank(fallbackAccount)]);
  const [attachment, setAttachment] = useState<{ key: string; name: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const upload = async (file: File | undefined) => {
    if (!file || !props.requestUpload) {
      return;
    }
    setUploadError(null);
    setUploading(true);
    const target = await props.requestUpload(props.property.propertySlug, { contentType: file.type, bytes: file.size });
    const sent = target && (await fetch(target.url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null))?.ok;
    setUploading(false);
    if (target && sent) {
      setAttachment({ key: target.key, name: file.name });
    } else {
      setUploadError(t('attachment_failed'));
    }
  };
  const vatApplies = seller?.vatRegistered ?? false;
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const amountOf = (line: Line) => {
    const q = milliOrNull(line.quantity);
    const p = minorOrNull(line.unitPrice, props.currency);
    return q === null || p === null ? null : lineAmount(q, p);
  };
  // The VAT the rate gives a line, as the field shows it until someone types their own
  const suggestion = (line: Line) => {
    const amount = amountOf(line);
    return vatApplies && props.options.vatBps !== null && amount !== null ? toDecimalString(suggestedVat(amount, props.options.vatBps), props.currency) : '';
  };
  const vatOf = (line: Line) => (!vatApplies ? '0' : line.vatTouched ? line.vat : suggestion(line) || '0');
  const update = (key: string, patch: Partial<Line>) => setLines(all => all.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const subtotal = lines.reduce((sum, l) => sum + (amountOf(l) ?? 0n), 0n);
  const vat = lines.reduce((sum, l) => sum + (minorOrNull(vatOf(l), props.currency) ?? 0n), 0n);
  const defaultDue = seller && head.billDate ? addDays(head.billDate, seller.paymentTermsDays) : null;
  const form = useActionForm(
    RecordBillInput,
    input => props.record({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { totalMinor: string }).totalMinor),
    {
      explain: (field, reason) => {
        if (field.endsWith('.vat')) {
          return reason === 'not_registered' ? t('error_vat_not_registered') : reason === 'off_rate' ? t('error_vat_off_rate') : t('error_vat');
        }
        if (field.endsWith('.quantity')) {
          return t('error_quantity');
        }
        if (field.endsWith('.unitPrice')) {
          return reason === 'decimals' ? t('error_decimals', { currency: props.currency, digits: minorDigits(props.currency) }) : t('error_price');
        }
        if (field.endsWith('.description')) {
          return t('error_description');
        }
        if (field.endsWith('.accountId')) {
          return t('error_account');
        }
        if (field.endsWith('.eventId')) {
          return t('error_line_event');
        }
        if (field.endsWith('.storeId') || field.endsWith('.stockItemId')) {
          return field.endsWith('.storeId') ? t('error_store') : t('error_stock_item');
        }
        if (field === 'billId') {
          return undefined;
        }
        return ({
          vendorId: reason === 'inactive' ? t('error_vendor_inactive') : t('error_vendor'),
          attachmentKey: t('attachment_failed'),
          billNumber: reason === 'taken' ? t('error_bill_taken') : t('error_bill_number'),
          billDate: reason === 'future' ? t('error_bill_future') : t('error_date'),
          dueDate: reason === 'before_bill' ? t('error_due_before') : t('error_date'),
          lines: t('error_lines'),
        } as Record<string, string>)[field];
      },
      detailKeys: ['accounts'],
      summary: fieldErrors => accountsMessage(fieldErrors.accounts, t),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          vendorId,
          ...head,
          attachmentKey: attachment?.key ?? null,
          lines: lines.map(l => ({ accountId: l.accountId, expenseCategoryId: l.categoryId || null, stockItemId: l.stockItemId || null, storeId: l.stockItemId ? l.storeId : null, eventId: l.stockItemId ? null : l.eventId || null, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, vat: vatOf(l) })),
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('bill_title')}</SheetTitle>
        <SheetDescription>{seller && props.vendorId ? t('bill_description_for', { name: seller.name }) : t('bill_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        {!props.vendorId && (
          <Field id="b-vendor" label={t('vendor')} error={err.vendorId} required>
            <select
              id="b-vendor"
              className={selectClass}
              value={vendorId}
              aria-required="true"
              onChange={(event) => {
                const next = active.find(v => v.id === event.target.value);
                setVendorId(event.target.value);
                // A new vendor's default account goes on lines nobody has filled in yet
                setLines(all => all.map(l => (l.description === '' && l.unitPrice === '' ? { ...l, accountId: next?.defaultAccountId ?? l.accountId } : l)));
              }}
              {...describedBy('b-vendor', err.vendorId)}
            >
              {active.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </Field>
        )}
        <div className="
          grid gap-4
          sm:grid-cols-2
        "
        >
          <Field id="b-number" label={t('bill_number')} hint={t('bill_number_hint')} error={err.billNumber} required>
            <Input id="b-number" className="num" value={head.billNumber} aria-required="true" onChange={event => setHead(h => ({ ...h, billNumber: event.target.value }))} {...describedBy('b-number', err.billNumber, true)} />
          </Field>
          <Field id="b-date" label={t('bill_date')} error={err.billDate} required>
            <Input id="b-date" type="date" className="num" max={props.businessDate} value={head.billDate} aria-required="true" onChange={event => setHead(h => ({ ...h, billDate: event.target.value }))} {...describedBy('b-date', err.billDate)} />
          </Field>
        </div>
        <Field id="b-due" label={t('due_date')} hint={defaultDue ? t('due_date_hint', { date: formatAd(defaultDue, locale) }) : undefined} error={err.dueDate}>
          <Input id="b-due" type="date" className="num" min={head.billDate} value={head.dueDate} onChange={event => setHead(h => ({ ...h, dueDate: event.target.value }))} {...describedBy('b-due', err.dueDate, defaultDue !== null)} />
        </Field>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">{t('lines')}</legend>
          {err.lines && <p className="text-xs text-destructive">{err.lines}</p>}
          <ol className="divide-y rounded-md border">
            {lines.map((line, index) => {
              const at = (name: string) => err[`lines.${index}.${name}`];
              const id = (name: string) => `b-line-${index}-${name}`;
              const amount = amountOf(line);
              return (
                <li key={line.key} className="space-y-3 p-3">
                  <div className="flex items-end gap-2">
                    <Field
                      id={id('description')}
                      label={t('line_description')}
                      error={at('description')}
                      className="flex-1 space-y-1.5"
                    >
                      <Input id={id('description')} value={line.description} onChange={event => update(line.key, { description: event.target.value })} {...describedBy(id('description'), at('description'))} />
                    </Field>
                    {lines.length > 1 && (
                      <Button type="button" size="icon" variant="ghost" aria-label={t('remove_line', { number: index + 1 })} onClick={() => setLines(all => all.filter(l => l.key !== line.key))}>
                        <X aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                  <Field id={id('account')} label={t('line_account')} error={at('accountId')}>
                    <select
                      id={id('account')}
                      className={selectClass}
                      value={line.stockItemId ? `s:${line.stockItemId}` : line.categoryId ? `c:${line.categoryId}` : `a:${line.accountId}`}
                      onChange={(event) => {
                        // A category sets its account; a stock item goes to Inventory in a store; an account clears both
                        const [kind, picked = ''] = event.target.value.split(':');
                        const category = props.options.categories.find(c => c.id === picked);
                        const item = props.options.stockItems.find(i => i.id === picked);
                        if (kind === 's' && item && props.options.inventoryAccountId) {
                          update(line.key, {
                            stockItemId: item.id,
                            storeId: line.storeId || props.options.stores[0]?.id || '',
                            eventId: '',
                            categoryId: '',
                            accountId: props.options.inventoryAccountId,
                            description: line.description || (locale === 'ne' && item.nameNe ? item.nameNe : item.name),
                          });
                          return;
                        }
                        update(line.key, kind === 'c' && category ? { categoryId: category.id, accountId: category.accountId, stockItemId: '', storeId: '' } : { categoryId: '', accountId: picked, stockItemId: '', storeId: '' });
                      }}
                      {...describedBy(id('account'), at('accountId'))}
                    >
                      {props.options.stockItems.length > 0 && (
                        <optgroup label={t('line_stock')}>
                          {props.options.stockItems.map(i => <option key={i.id} value={`s:${i.id}`}>{locale === 'ne' && i.nameNe ? i.nameNe : i.name}</option>)}
                        </optgroup>
                      )}
                      {props.options.categories.length > 0 && (
                        <optgroup label={t('line_categories')}>
                          {props.options.categories.map(c => <option key={c.id} value={`c:${c.id}`}>{locale === 'ne' && c.nameNe ? c.nameNe : c.name}</option>)}
                        </optgroup>
                      )}
                      <optgroup label={t('line_accounts')}>
                        {props.options.accounts.map(a => <option key={a.id} value={`a:${a.id}`}>{`${a.code} · ${a.name}`}</option>)}
                      </optgroup>
                    </select>
                  </Field>
                  {line.stockItemId && (
                    <Field id={id('store')} label={t('line_store')} hint={t('line_store_hint')} error={at('storeId') ?? at('stockItemId')}>
                      <select id={id('store')} className={selectClass} value={line.storeId} onChange={event => update(line.key, { storeId: event.target.value })} {...describedBy(id('store'), at('storeId') ?? at('stockItemId'), true)}>
                        {props.options.stores.map(o => <option key={o.id} value={o.id}>{locale === 'ne' && o.nameNe ? o.nameNe : o.name}</option>)}
                      </select>
                    </Field>
                  )}
                  {!line.stockItemId && props.options.events.length > 0 && (
                    <Field id={id('event')} label={t('line_event')} error={at('eventId')}>
                      <select id={id('event')} className={selectClass} value={line.eventId} onChange={event => update(line.key, { eventId: event.target.value })} {...describedBy(id('event'), at('eventId'))}>
                        <option value="">{t('line_no_event')}</option>
                        {props.options.events.map(e => <option key={e.id} value={e.id}>{t('line_event_option', { no: e.eventNo, name: e.name, date: formatAd(e.firstDay, locale) })}</option>)}
                      </select>
                    </Field>
                  )}
                  <div className="grid grid-cols-3 gap-2">
                    <Field id={id('quantity')} label={stockUnit(line) ? t('line_quantity_in', { unit: ts(`unit_${stockUnit(line)}` as 'unit_kg') }) : t('line_quantity')} error={at('quantity')}>
                      <Input
                        id={id('quantity')}
                        inputMode="decimal"
                        className="num"
                        value={line.quantity}
                        onChange={event => update(line.key, { quantity: event.target.value })}
                        {...describedBy(id('quantity'), at('quantity'))}
                      />
                    </Field>
                    <Field id={id('price')} label={t('line_price')} error={at('unitPrice')}>
                      <Input
                        id={id('price')}
                        inputMode="decimal"
                        className="num"
                        value={line.unitPrice}
                        onChange={event => update(line.key, { unitPrice: event.target.value })}
                        {...describedBy(id('price'), at('unitPrice'))}
                      />
                    </Field>
                    <Field id={id('vat')} label={t('line_vat')} error={at('vat')}>
                      <Input
                        id={id('vat')}
                        inputMode="decimal"
                        className="num"
                        disabled={!vatApplies}
                        value={vatApplies ? (line.vatTouched ? line.vat : suggestion(line)) : ''}
                        placeholder={vatApplies ? undefined : t('no_vat')}
                        onChange={event => update(line.key, { vat: event.target.value, vatTouched: true })}
                        {...describedBy(id('vat'), at('vat'))}
                      />
                    </Field>
                  </div>
                  <p className="
                    flex justify-between text-xs text-muted-foreground
                  "
                  >
                    <span>{t('line_amount')}</span>
                    <span className="num">{amount === null ? '—' : money(amount)}</span>
                  </p>
                </li>
              );
            })}
          </ol>
          <Button type="button" size="sm" variant="outline" onClick={() => setLines(all => [...all, blank(lines.at(-1)?.accountId ?? fallbackAccount, lines.at(-1)?.categoryId)])}>
            <Plus aria-hidden="true" />
            {t('add_line')}
          </Button>
        </fieldset>

        {props.requestUpload && (
          <Field id="b-attachment" label={t('attachment')} hint={uploading ? t('attachment_uploading') : t('attachment_hint')} error={uploadError ?? err.attachmentKey}>
            {attachment
              ? (
                  <div className="
                    flex items-center justify-between gap-2 rounded-md border
                    px-3 py-2 text-sm
                  "
                  >
                    <span className="truncate">{attachment.name}</span>
                    <Button type="button" size="icon" variant="ghost" aria-label={t('attachment_remove', { name: attachment.name })} onClick={() => setAttachment(null)}>
                      <X aria-hidden="true" />
                    </Button>
                  </div>
                )
              : (
                  <label
                    htmlFor="b-attachment"
                    className={`
                      flex min-h-10 cursor-pointer items-center gap-2 rounded-md
                      border border-dashed px-3 text-sm text-muted-foreground
                      hover:bg-accent hover:text-foreground
                      has-focus-visible:ring-2 has-focus-visible:ring-ring
                    `}
                  >
                    <Paperclip aria-hidden="true" className="size-4" />
                    {t('attachment_add')}
                    <input
                      id="b-attachment"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
                      capture="environment"
                      className="sr-only"
                      disabled={uploading}
                      onChange={(event) => {
                        void upload(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                      {...describedBy('b-attachment', uploadError ?? err.attachmentKey, true)}
                    />
                  </label>
                )}
          </Field>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="b-note">{t('note')}</Label>
          <Input id="b-note" value={head.note} onChange={event => setHead(h => ({ ...h, note: event.target.value }))} />
        </div>

        <dl className="
          grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 border-t pt-3 text-sm
        "
        >
          <dt className="text-muted-foreground">{t('subtotal')}</dt>
          <dd className="text-right num">{money(subtotal)}</dd>
          <dt className="text-muted-foreground">{t('vat')}</dt>
          <dd className="text-right num">{money(vat)}</dd>
          <dt className="font-medium">{t('total')}</dt>
          <dd className="text-right num font-medium">{money(subtotal + vat)}</dd>
        </dl>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={!seller || uploading}>{form.pending ? t('saving') : t('record_bill')}</Button>
      </SheetFooter>
    </form>
  );
}
