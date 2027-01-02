'use client';

import type { BillView, VendorDetail as Detail } from '../queries';
import type { RequestReceiptUpload } from './ExpenseForm';
import type { OpenReceipt } from './ReceiptButton';
import type { ActionCall, ActionResult } from '@/server/action';
import { ChevronRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, formatMoney, toDecimalString, toMinor } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';
import { suggestedVat, tdsOf } from '../bills';
import { AP_METHODS, CancelBillInput, RecordVendorCreditInput, RecordVendorPaymentInput } from '../model';
import { BillForm } from './BillForm';
import { accountsMessage, billMessage } from './messages';
import { ReceiptButton } from './ReceiptButton';
import { VendorForm } from './VendorForm';
import { OwedStrip } from './Vendors';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Sheetful = { mode: 'edit' } | { mode: 'bill' } | { mode: 'pay' } | { mode: 'credit'; bill: BillView } | { mode: 'cancel'; bill: BillView } | null;

const th = 'px-4 py-2 font-medium';

function minorOrNull(value: string, currency: string): bigint | null {
  try {
    return value.trim() === '' ? null : toMinor(value.trim(), currency);
  } catch {
    return null;
  }
}

/** A bill's state in one word: cancelled, paid, overdue, part paid, or nothing for an open bill on time. */
function BillState(props: { bill: BillView }) {
  const t = useTranslations('Payables');
  const b = props.bill;
  if (b.cancelled) {
    return <StatusBadge tone="neutral">{t('state_cancelled')}</StatusBadge>;
  }
  if (b.openMinor === '0') {
    return <StatusBadge tone="ok">{t('state_paid')}</StatusBadge>;
  }
  if (b.overdue) {
    return <StatusBadge tone="danger">{t('state_overdue')}</StatusBadge>;
  }
  return b.openMinor === b.totalMinor ? null : <StatusBadge tone="info">{t('state_part_paid')}</StatusBadge>;
}

/**
 * One vendor (Unit 15.1, FR-28.1): what it is owed by age, its bills newest first (each opens to its
 * lines), payments and credit notes. Bills, payments, credits, cancellations and edits happen in side
 * sheets; a statement prints from the browser.
 */
export function VendorDetail(props: {
  detail: Detail;
  businessDate: string;
  currency: string;
  property: PropertyRef;
  /** Each null without its permission. */
  actions: { save: PropertyAction | null; record: PropertyAction | null; pay: PropertyAction | null; credit: PropertyAction | null; cancel: PropertyAction | null };
  /** Attaching a bill's photo (null without storage) and opening one (Unit 15.2). */
  requestUpload?: RequestReceiptUpload | null;
  openReceipt?: OpenReceipt;
}) {
  const t = useTranslations('Payables');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { vendor, bills, payments, credits, spot, options } = props.detail;
  const te = useTranslations('Expenses');
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const owed = BigInt(vendor.balanceMinor);
  const open = (next: NonNullable<Sheetful>) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  const toggle = (id: string) => setExpanded((was) => {
    const next = new Set(was);
    if (!next.delete(id)) {
      next.add(id);
    }
    return next;
  });
  const statementHref = `/dashboard/${props.property.propertySlug}/vendors/${vendor.id}/statement`;
  const manageBill = (b: BillView) => !b.cancelled && b.openMinor !== '0' && (props.actions.credit || (props.actions.cancel && b.paidMinor === '0' && b.creditedMinor === '0'));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t('tax_id', { kind: taxIdKind })}</dt>
          <dd className="num">{vendor.taxId ?? '—'}</dd>
          <dt className="text-muted-foreground">{t('vat')}</dt>
          <dd>{vendor.vatRegistered ? t('vat_yes') : t('vat_no')}</dd>
          <dt className="text-muted-foreground">{t('terms')}</dt>
          <dd>{t('terms_days', { count: vendor.paymentTermsDays, days: formatCount(vendor.paymentTermsDays, locale) })}</dd>
          {vendor.contactName && (
            <>
              <dt className="text-muted-foreground">{t('contact')}</dt>
              <dd>{vendor.contactName}</dd>
            </>
          )}
          {vendor.phone && (
            <>
              <dt className="text-muted-foreground">{t('phone')}</dt>
              <dd className="num">{vendor.phone}</dd>
            </>
          )}
        </dl>
        <div className="flex flex-wrap gap-2">
          {props.actions.record && vendor.isActive && <Button type="button" size="sm" onClick={() => open({ mode: 'bill' })}>{t('record_bill')}</Button>}
          {props.actions.pay && owed > 0n && <Button type="button" size="sm" variant={props.actions.record && vendor.isActive ? 'outline' : 'default'} onClick={() => open({ mode: 'pay' })}>{t('record_payment')}</Button>}
          <Button asChild size="sm" variant="outline">
            <a href={statementHref} target="_blank" rel="noopener">{t('print_statement')}</a>
          </Button>
          {props.actions.save && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'edit' })}>{t('edit')}</Button>}
        </div>
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

      <OwedStrip aging={props.detail.aging} overdueMinor={vendor.overdueMinor} currency={props.currency} label={t('aging_label_vendor', { name: vendor.name })} />

      <section aria-labelledby="bills" className="space-y-2">
        <h2 id="bills" className="text-base font-semibold">{t('bills')}</h2>
        {bills.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_bills')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('bills')}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th scope="col" className={th}>{t('col_bill')}</th>
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden
                          sm:table-cell
                        `)}
                      >
                        {t('col_due')}
                      </th>
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden text-right
                          md:table-cell
                        `)}
                      >
                        {t('col_total')}
                      </th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_open')}</th>
                      <th scope="col" className={cn(th, 'w-0')}>
                        <span className="sr-only">
                          {t('col_actions')}
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {bills.map((b) => {
                      const shown = expanded.has(b.id);
                      return (
                        <Fragment key={b.id}>
                          <tr className={cn('align-top', b.cancelled && `
                            text-muted-foreground
                          `)}
                          >
                            <td className="px-4 py-2">
                              <button
                                type="button"
                                className="
                                  flex items-center gap-1 text-left font-medium
                                  underline-offset-4
                                  hover:underline
                                  focus-visible:outline-2
                                  focus-visible:outline-offset-2
                                  focus-visible:outline-ring
                                "
                                aria-expanded={shown}
                                aria-controls={`bill-${b.id}`}
                                onClick={() => toggle(b.id)}
                              >
                                <ChevronRight
                                  aria-hidden="true"
                                  className={cn(`
                                    size-3.5 shrink-0 text-muted-foreground
                                  `, shown && `rotate-90`)}
                                />
                                <span className="num">{b.billNumber}</span>
                              </button>
                              <span className="
                                block num text-xs text-muted-foreground
                              "
                              >
                                {formatAd(b.billDate, locale)}
                              </span>
                              <span className="mt-1 flex flex-wrap gap-1"><BillState bill={b} /></span>
                            </td>
                            <td className="
                              hidden px-4 py-2 num whitespace-nowrap
                              sm:table-cell
                            "
                            >
                              {formatAd(b.dueDate, locale)}
                            </td>
                            <td className="
                              hidden px-4 py-2 text-right num whitespace-nowrap
                              md:table-cell
                            "
                            >
                              {money(b.totalMinor)}
                            </td>
                            <td className="
                              px-4 py-2 text-right num whitespace-nowrap
                            "
                            >
                              {b.cancelled ? '—' : money(b.openMinor)}
                            </td>
                            <td className="
                              px-2 py-1 text-right whitespace-nowrap
                            "
                            >
                              {manageBill(b) && props.actions.credit && (
                                <Button type="button" size="sm" variant="ghost" onClick={() => open({ mode: 'credit', bill: b })} aria-label={t('credit_bill', { number: b.billNumber })}>
                                  {t('credit')}
                                </Button>
                              )}
                              {manageBill(b) && props.actions.cancel && b.paidMinor === '0' && b.creditedMinor === '0' && (
                                <Button type="button" size="sm" variant="ghost" onClick={() => open({ mode: 'cancel', bill: b })} aria-label={t('cancel_bill', { number: b.billNumber })}>
                                  {t('cancel')}
                                </Button>
                              )}
                            </td>
                          </tr>
                          {shown && (
                            <tr id={`bill-${b.id}`} className="bg-muted/40">
                              <td colSpan={5} className="px-4 py-3">
                                <table className="w-full text-xs">
                                  <caption className="sr-only">{t('lines_of', { number: b.billNumber })}</caption>
                                  <thead className="
                                    text-left text-muted-foreground
                                  "
                                  >
                                    <tr>
                                      <th
                                        scope="col"
                                        className="py-1 pr-3 font-medium"
                                      >
                                        {t('line_description')}
                                      </th>
                                      <th
                                        scope="col"
                                        className="
                                          hidden py-1 pr-3 font-medium
                                          sm:table-cell
                                        "
                                      >
                                        {t('line_account')}
                                      </th>
                                      <th
                                        scope="col"
                                        className="
                                          py-1 pr-3 text-right font-medium
                                        "
                                      >
                                        {t('line_quantity')}
                                      </th>
                                      <th
                                        scope="col"
                                        className="
                                          hidden py-1 pr-3 text-right
                                          font-medium
                                          sm:table-cell
                                        "
                                      >
                                        {t('line_price')}
                                      </th>
                                      <th
                                        scope="col"
                                        className="
                                          py-1 pr-3 text-right font-medium
                                        "
                                      >
                                        {t('line_amount')}
                                      </th>
                                      <th
                                        scope="col"
                                        className="py-1 text-right font-medium"
                                      >
                                        {t('line_vat')}
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {b.lines.map(line => (
                                      <tr key={line.lineNo}>
                                        <td className="py-1 pr-3">{line.description}</td>
                                        <td className="
                                          hidden py-1 pr-3 text-muted-foreground
                                          sm:table-cell
                                        "
                                        >
                                          {line.account}
                                        </td>
                                        <td className="py-1 pr-3 text-right num">{line.quantity}</td>
                                        <td className="
                                          hidden py-1 pr-3 text-right num
                                          sm:table-cell
                                        "
                                        >
                                          {money(line.unitPriceMinor)}
                                        </td>
                                        <td className="py-1 pr-3 text-right num">{money(line.amountMinor)}</td>
                                        <td className="py-1 text-right num">{money(line.vatMinor)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                                {b.attachmentKey && props.openReceipt && (
                                  <div className="mt-2">
                                    <ReceiptButton propertySlug={props.property.propertySlug} storageKey={b.attachmentKey} open={props.openReceipt} label={t('attachment_view')} />
                                  </div>
                                )}
                                {(b.note || b.paidMinor !== '0' || b.creditedMinor !== '0') && (
                                  <p className="
                                    mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs
                                    text-muted-foreground
                                  "
                                  >
                                    {b.note && <span>{b.note}</span>}
                                    {b.paidMinor !== '0' && <span>{t('paid_so_far', { amount: money(b.paidMinor) })}</span>}
                                    {b.creditedMinor !== '0' && <span>{t('credited_so_far', { amount: money(b.creditedMinor) })}</span>}
                                  </p>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="payments" className="space-y-2">
        <h2 id="payments" className="text-base font-semibold">{t('payments')}</h2>
        {payments.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_payments')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('payments')}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th scope="col" className={th}>{t('col_date')}</th>
                      <th scope="col" className={th}>{t('col_method')}</th>
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden text-right
                          sm:table-cell
                        `)}
                      >
                        {t('col_tds')}
                      </th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {payments.map(p => (
                      <tr key={p.id}>
                        <td className="px-4 py-2 num whitespace-nowrap">{formatAd(p.businessDate, locale)}</td>
                        <td className="px-4 py-2">
                          {t(`method_${p.method === 'cash' || p.method === 'bank' ? p.method : 'other'}`)}
                          {p.reference && (
                            <span className="
                              block num text-xs text-muted-foreground
                            "
                            >
                              {p.reference}
                            </span>
                          )}
                        </td>
                        <td className="
                          hidden px-4 py-2 text-right num text-muted-foreground
                          sm:table-cell
                        "
                        >
                          {p.tdsMinor === '0' ? '—' : money(p.tdsMinor)}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(p.amountMinor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      {credits.length > 0 && (
        <section aria-labelledby="credits" className="space-y-2">
          <h2 id="credits" className="text-base font-semibold">{t('credits')}</h2>
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('credits')}</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className={th}>{t('col_date')}</th>
                  <th scope="col" className={th}>{t('col_reason')}</th>
                  <th
                    scope="col"
                    className={cn(th, `
                      hidden
                      sm:table-cell
                    `)}
                  >
                    {t('col_bill')}
                  </th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {credits.map(c => (
                  <tr key={c.id}>
                    <td className="px-4 py-2 num whitespace-nowrap">{formatAd(c.businessDate, locale)}</td>
                    <td className="px-4 py-2">
                      {c.reason}
                      {c.creditNumber && (
                        <span className="
                          block num text-xs text-muted-foreground
                        "
                        >
                          {c.creditNumber}
                        </span>
                      )}
                    </td>
                    <td className="
                      hidden px-4 py-2 num text-muted-foreground
                      sm:table-cell
                    "
                    >
                      {c.billNumber}
                    </td>
                    <td className="px-4 py-2 text-right num whitespace-nowrap">{money((BigInt(c.amountMinor) + BigInt(c.vatMinor)).toString())}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="spot" className="space-y-2">
        <div className="
          flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1
        "
        >
          <h2 id="spot" className="text-base font-semibold">{t('spot')}</h2>
          {spot.count > 0 && (
            <p className="text-sm text-muted-foreground">
              {t.rich('spot_total', {
                total: money(spot.totalMinor),
                n: spot.count,
                count: formatCount(spot.count, locale),
                b: chunks => <span className="num font-medium text-foreground">{chunks}</span>,
              })}
            </p>
          )}
        </div>
        <p className="text-xs text-muted-foreground">{t('spot_hint')}</p>
        {spot.rows.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('spot_none')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('spot')}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th scope="col" className={th}>{t('col_date')}</th>
                      <th scope="col" className={th}>{te('description')}</th>
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden
                          sm:table-cell
                        `)}
                      >
                        {t('col_method')}
                      </th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {spot.rows.map((e) => {
                      const category = locale === 'ne' && e.categoryNe ? e.categoryNe : e.category;
                      const off = e.status === 'reversed' || e.status === 'rejected';
                      return (
                        <tr
                          key={e.id}
                          className={cn(off && `text-muted-foreground`)}
                        >
                          <td className="px-4 py-2 num whitespace-nowrap">
                            <Link
                              href={`/dashboard/${props.property.propertySlug}/expenses?date=${e.businessDate}`}
                              className="
                                underline-offset-4
                                hover:underline
                                focus-visible:underline
                                focus-visible:outline-none
                              "
                            >
                              {formatAd(e.businessDate, locale)}
                            </Link>
                          </td>
                          <td className="px-4 py-2">
                            <span className="font-medium">{e.description ?? category}</span>
                            {(e.status === 'waiting' || off) && (
                              <StatusBadge
                                tone={e.status === 'waiting' ? 'warn' : e.status === 'rejected' ? 'danger' : 'neutral'}
                                className="ml-2 align-middle"
                              >
                                {te(`status_${e.status}`)}
                              </StatusBadge>
                            )}
                            {e.description && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {category}
                              </span>
                            )}
                          </td>
                          <td className="
                            hidden px-4 py-2 text-muted-foreground
                            sm:table-cell
                          "
                          >
                            {t(`method_${e.method}`)}
                          </td>
                          <td className={cn(`
                            px-4 py-2 text-right num whitespace-nowrap
                          `, off && `line-through`)}
                          >
                            {money(e.totalMinor)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
        {spot.more && <p className="text-xs text-muted-foreground">{t('spot_more', { count: formatCount(spot.rows.length, locale) })}</p>}
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className={sheet?.mode === 'bill'
          ? `
            w-full gap-0 overflow-y-auto
            sm:max-w-lg
          `
          : `
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          `}
        >
          {sheet?.mode === 'edit' && props.actions.save && (
            <VendorForm vendor={vendor} accounts={options.accounts} property={props.property} save={props.actions.save} submissionKey={key} onDone={() => done(t('saved'))} />
          )}
          {sheet?.mode === 'bill' && props.actions.record && (
            <BillForm
              vendors={[vendor]}
              vendorId={vendor.id}
              options={options}
              businessDate={props.businessDate}
              currency={props.currency}
              property={props.property}
              record={props.actions.record}
              requestUpload={props.requestUpload}
              submissionKey={key}
              onDone={total => done(t('bill_recorded', { amount: money(total) }))}
            />
          )}
          {sheet?.mode === 'pay' && props.actions.pay && (
            <PaymentForm detail={props.detail} currency={props.currency} property={props.property} pay={props.actions.pay} submissionKey={key} onDone={amount => done(t('payment_recorded', { amount }))} />
          )}
          {sheet?.mode === 'credit' && props.actions.credit && (
            <CreditForm bill={sheet.bill} vatRegistered={vendor.vatRegistered} options={options} currency={props.currency} property={props.property} credit={props.actions.credit} submissionKey={key} onDone={() => done(t('credit_recorded', { number: sheet.bill.billNumber }))} />
          )}
          {sheet?.mode === 'cancel' && props.actions.cancel && (
            <CancelForm bill={sheet.bill} currency={props.currency} property={props.property} cancel={props.actions.cancel} submissionKey={key} onDone={() => done(t('bill_cancelled', { number: sheet.bill.billNumber }))} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

// A bank transfer or cheque needs its reference (the server checks it again): caught before anything is sent
const PAYMENT_FORM = RecordVendorPaymentInput.superRefine((value, issues) => {
  if (value.method === 'bank' && !value.reference) {
    issues.addIssue({ code: 'custom', path: ['reference'], message: 'required' });
  }
});

/**
 * Paying the vendor, to its oldest bills first. With a TDS type, the base starts at the open bills' share
 * before VAT of the amount paid; the sheet shows the TDS and what the vendor actually receives.
 */
function PaymentForm(props: { detail: Detail; currency: string; property: PropertyRef; pay: PropertyAction; submissionKey: string; onDone: (amount: string) => void }) {
  const t = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const owedMinor = BigInt(props.detail.vendor.balanceMinor);
  const owed = formatMoney(owedMinor, props.currency, locale);
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const types = props.detail.options.tdsTypes;
  const [values, setValues] = useState(() => ({ method: 'bank' as (typeof AP_METHODS)[number], amount: toDecimalString(owedMinor, props.currency), reference: '', tdsTypeId: '', tdsBase: '', baseTouched: false }));
  // The open bills' share before VAT, oldest first, of what this payment covers
  const baseFor = (amount: bigint) => {
    let left = amount;
    let base = 0n;
    for (const b of [...props.detail.bills].reverse()) {
      const open = BigInt(b.openMinor);
      if (left <= 0n || open <= 0n) {
        continue;
      }
      const take = open < left ? open : left;
      base += take * BigInt(b.subtotalMinor) / BigInt(b.totalMinor);
      left -= take;
    }
    return base;
  };
  const amountMinor = minorOrNull(values.amount, props.currency);
  const type = types.find(x => x.id === values.tdsTypeId) ?? null;
  const base = values.baseTouched ? values.tdsBase : amountMinor === null ? '' : toDecimalString(baseFor(amountMinor), props.currency);
  const baseMinor = minorOrNull(base, props.currency);
  const withheld = type && baseMinor !== null ? tdsOf(baseMinor, type.rateBps) : 0n;
  const form = useActionForm(
    PAYMENT_FORM,
    input => props.pay({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone(formatMoney(BigInt((result.data as { amountMinor: string }).amountMinor), props.currency, locale)),
    {
      explain: (field, reason) => ({
        amount: reason === 'over_balance' ? t('error_over_balance', { owed }) : t('error_amount'),
        reference: t('error_reference'),
        tdsTypeId: t('error_tds_type'),
        tdsBase: reason === 'over_amount' ? t('error_tds_over') : reason === 'zero' ? t('error_tds_zero') : t('error_amount'),
      } as Record<string, string>)[field],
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
        form.submit({ vendorId: props.detail.vendor.id, method: values.method, amount: values.amount, reference: values.reference, tdsTypeId: values.tdsTypeId || null, tdsBase: type ? base : '' });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('payment_title')}</SheetTitle>
        <SheetDescription>{t('payment_description', { owed })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="vp-method" label={t('method')}>
          <select id="vp-method" className={selectClass} value={values.method} onChange={event => setValues(v => ({ ...v, method: event.target.value as typeof v.method }))}>
            {AP_METHODS.map(method => <option key={method} value={method}>{t(`method_${method}`)}</option>)}
          </select>
        </Field>
        <Field id="vp-amount" label={t('amount', { currency: props.currency })} hint={t('amount_hint')} error={err.amount} required>
          <Input id="vp-amount" inputMode="decimal" className="num" value={values.amount} aria-required="true" onChange={event => setValues(v => ({ ...v, amount: event.target.value }))} {...describedBy('vp-amount', err.amount, true)} />
        </Field>
        <Field id="vp-ref" label={t('reference')} hint={values.method === 'bank' ? t('reference_hint_bank') : t('reference_hint')} error={err.reference} required={values.method === 'bank'}>
          <Input id="vp-ref" className="num" value={values.reference} aria-required={values.method === 'bank'} onChange={event => setValues(v => ({ ...v, reference: event.target.value }))} {...describedBy('vp-ref', err.reference, true)} />
        </Field>
        {types.length > 0 && (
          <fieldset className="space-y-4 border-t pt-4">
            <legend className="sr-only">{t('tds')}</legend>
            <Field id="vp-tds" label={t('tds')} hint={t('tds_hint')} error={err.tdsTypeId}>
              <select id="vp-tds" className={selectClass} value={values.tdsTypeId} onChange={event => setValues(v => ({ ...v, tdsTypeId: event.target.value }))} {...describedBy('vp-tds', err.tdsTypeId, true)}>
                <option value="">{t('tds_none')}</option>
                {types.map(x => <option key={x.id} value={x.id}>{t('tds_option', { name: x.name, percent: bpsToPercent(x.rateBps) })}</option>)}
              </select>
            </Field>
            {type && (
              <>
                <Field id="vp-base" label={t('tds_base', { currency: props.currency })} hint={t('tds_base_hint')} error={err.tdsBase}>
                  <Input id="vp-base" inputMode="decimal" className="num" value={base} onChange={event => setValues(v => ({ ...v, tdsBase: event.target.value, baseTouched: true }))} {...describedBy('vp-base', err.tdsBase, true)} />
                </Field>
                <dl className="
                  grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm
                "
                >
                  <dt className="text-muted-foreground">{t('tds_withheld')}</dt>
                  <dd className="text-right num">{money(withheld)}</dd>
                  <dt className="font-medium">{t('vendor_receives')}</dt>
                  <dd className="text-right num font-medium">{amountMinor === null ? '—' : money(amountMinor - withheld)}</dd>
                </dl>
              </>
            )}
          </fieldset>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('record_payment')}</Button>
      </SheetFooter>
    </form>
  );
}

/** A vendor's credit note against one bill: an amount before VAT on an account, its VAT, and why. */
function CreditForm(props: { bill: BillView; vatRegistered: boolean; options: Detail['options']; currency: string; property: PropertyRef; credit: PropertyAction; submissionKey: string; onDone: () => void }) {
  const t = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const open = formatMoney(BigInt(props.bill.openMinor), props.currency, locale);
  const [values, setValues] = useState(() => ({ accountId: props.bill.lines[0]?.accountId ?? props.options.accounts[0]?.id ?? '', creditNumber: '', amount: '', vat: '', vatTouched: false, reason: '' }));
  const amountMinor = minorOrNull(values.amount, props.currency);
  const vatApplies = props.vatRegistered && BigInt(props.bill.vatMinor) > 0n;
  const suggestion = vatApplies && props.options.vatBps !== null && amountMinor !== null ? toDecimalString(suggestedVat(amountMinor, props.options.vatBps), props.currency) : '';
  const vat = !vatApplies ? '0' : values.vatTouched ? values.vat : suggestion || '0';
  const form = useActionForm(
    RecordVendorCreditInput,
    input => props.credit({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: (field, reason) => ({
        amount: reason === 'over_open' ? t('error_over_open', { open }) : t('error_amount'),
        vat: reason === 'over_bill_vat' ? t('error_vat_over_bill') : t('error_vat'),
        accountId: t('error_account'),
        reason: t('error_reason'),
      } as Record<string, string>)[field],
      detailKeys: ['billId', 'accounts'],
      summary: fieldErrors => billMessage(fieldErrors.billId, t) ?? accountsMessage(fieldErrors.accounts, t),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ billId: props.bill.id, accountId: values.accountId, creditNumber: values.creditNumber, amount: values.amount, vat, reason: values.reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('credit_title')}</SheetTitle>
        <SheetDescription>{t('credit_description', { number: props.bill.billNumber, open })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="vc-number" label={t('credit_number')} hint={t('credit_number_hint')} error={err.creditNumber}>
          <Input id="vc-number" className="num" value={values.creditNumber} onChange={event => setValues(v => ({ ...v, creditNumber: event.target.value }))} {...describedBy('vc-number', err.creditNumber, true)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="vc-amount" label={t('credit_amount', { currency: props.currency })} error={err.amount} required>
            <Input id="vc-amount" inputMode="decimal" className="num" value={values.amount} aria-required="true" onChange={event => setValues(v => ({ ...v, amount: event.target.value }))} {...describedBy('vc-amount', err.amount)} />
          </Field>
          <Field id="vc-vat" label={t('line_vat')} error={err.vat}>
            <Input id="vc-vat" inputMode="decimal" className="num" disabled={!vatApplies} placeholder={vatApplies ? undefined : t('no_vat')} value={vatApplies ? (values.vatTouched ? values.vat : suggestion) : ''} onChange={event => setValues(v => ({ ...v, vat: event.target.value, vatTouched: true }))} {...describedBy('vc-vat', err.vat)} />
          </Field>
        </div>
        <Field id="vc-account" label={t('credit_account')} hint={t('credit_account_hint')} error={err.accountId} required>
          <select id="vc-account" className={selectClass} value={values.accountId} aria-required="true" onChange={event => setValues(v => ({ ...v, accountId: event.target.value }))} {...describedBy('vc-account', err.accountId, true)}>
            {props.options.accounts.map(a => <option key={a.id} value={a.id}>{`${a.code} · ${a.name}`}</option>)}
          </select>
        </Field>
        <Field id="vc-reason" label={t('reason')} hint={t('credit_reason_hint')} error={err.reason} required>
          <Input id="vc-reason" value={values.reason} aria-required="true" onChange={event => setValues(v => ({ ...v, reason: event.target.value }))} {...describedBy('vc-reason', err.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('record_credit')}</Button>
      </SheetFooter>
    </form>
  );
}

/** Cancelling a bill entered by mistake, with a reason: it can't be undone, so the button says so. */
function CancelForm(props: { bill: BillView; currency: string; property: PropertyRef; cancel: PropertyAction; submissionKey: string; onDone: () => void }) {
  const t = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [reason, setReason] = useState('');
  const form = useActionForm(
    CancelBillInput,
    input => props.cancel({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    { explain: field => (field === 'reason' ? t('error_reason') : undefined), detailKeys: ['billId'], summary: fieldErrors => billMessage(fieldErrors.billId, t) },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ billId: props.bill.id, reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('cancel_title', { number: props.bill.billNumber })}</SheetTitle>
        <SheetDescription>{t('cancel_description', { total: formatMoney(BigInt(props.bill.totalMinor), props.currency, locale) })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="vx-reason" label={t('reason')} hint={t('cancel_reason_hint')} error={err.reason} required>
          <Input id="vx-reason" value={reason} aria-required="true" onChange={event => setReason(event.target.value)} {...describedBy('vx-reason', err.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" variant="destructive" pending={form.pending}>{form.pending ? t('saving') : t('cancel_confirm')}</Button>
      </SheetFooter>
    </form>
  );
}
