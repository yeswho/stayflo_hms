'use client';

import type { InvoiceRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusDot } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { getPathname, useRouter } from '@/libs/I18nNavigation';
import { TAX_ID_INPUT } from '@/utils/markets';
import { formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { withTaxIdCheck } from '@/utils/taxIdField';
import { CreditNoteInput, IssueInvoiceInput } from '../model';

/** IRD CBMS sync (Nepal, Unit 11.1): in CBMS, on its way, or waiting for staff. */
const CBMS_TONE = { synced: 'ok', pending: 'info', failed: 'danger' } as const;

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Window = { id: string; windowNo: number; payeeName: string; payeePan: string | null };
type Props = {
  invoices: InvoiceRow[];
  /** The folio windows invoices can be issued for. */
  windows: Window[];
  currency: string;
  property: { propertySlug: string; propertyId: string };
  can: { issue: boolean; creditNote: boolean };
  actions: { issue: PropertyAction | null; creditNote: PropertyAction | null; print: PropertyAction };
};
type Sheetful = { mode: 'issue' } | { mode: 'credit'; invoice: InvoiceRow } | null;

/**
 * The invoices and credit notes of a reservation's windows or a house account (FR-13.1–13.4, Unit 4.8).
 * An invoice bills what its window hasn't been billed for; check-out issues them too. Nothing here is
 * edited: a wrong invoice is cancelled by a credit note, which reverses its charges. Print opens the
 * print view (each print after the first is marked as a copy); PDF downloads the archived original.
 */
export function Invoices(props: Props) {
  const t = useTranslations('Invoices');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const windowOf = new Map(props.windows.map(w => [w.id, w]));
  const canIssue = props.can.issue && Boolean(props.actions.issue) && props.windows.length > 0;
  const open = (next: NonNullable<Sheetful>) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setError(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  /** Counts the print first (FR-13.3), then opens the print view or the PDF in a new tab. */
  const print = (invoice: InvoiceRow, pdf: boolean) => {
    setNotice(null);
    setError(null);
    // Opened now, while the click still counts as the user's: a tab opened after an await is blocked
    const tab = window.open('', '_blank');
    startBusy(async () => {
      const result = await props.actions.print({ ...props.property, input: { invoiceId: invoice.id, pdf }, idempotencyKey: crypto.randomUUID() });
      if (!result.ok) {
        tab?.close();
        setError(result.error.fieldErrors?.invoiceId?.[0] === 'pdf_pending' ? t('error_pdf_pending') : t('error_generic'));
        return;
      }
      const data = result.data as { printNo: number; url: string | null };
      const url = pdf ? data.url! : `${getPathname({ href: `/dashboard/${props.property.propertySlug}/invoices/${invoice.id}/print`, locale })}?print=1`;
      if (tab) {
        tab.location.href = url;
      } else {
        window.location.href = url;
      }
      setNotice(data.printNo > 1 ? t('printed_copy', { number: invoice.number, print: data.printNo }) : t('printed', { number: invoice.number }));
      router.refresh();
    });
  };

  const buttons = (inv: InvoiceRow) => (
    <div className="flex flex-wrap justify-end gap-1">
      {props.can.creditNote && props.actions.creditNote && inv.series === 'invoice' && !inv.related && (
        <Button type="button" size="sm" variant="ghost" aria-label={t('credit_note_aria', { number: inv.number })} onClick={() => open({ mode: 'credit', invoice: inv })}>{t('credit_note')}</Button>
      )}
      <Button type="button" size="sm" variant="ghost" pending={busy} aria-label={t('print_aria', { number: inv.number })} onClick={() => print(inv, false)}>{t('print')}</Button>
      <Button type="button" size="sm" variant="ghost" pending={busy} disabled={!inv.pdfReady} title={inv.pdfReady ? undefined : t('pdf_pending')} aria-label={inv.pdfReady ? t('pdf_aria', { number: inv.number }) : t('pdf_pending_aria', { number: inv.number })} onClick={() => print(inv, true)}>{t('pdf')}</Button>
    </div>
  );

  if (props.invoices.length === 0 && !canIssue) {
    return null;
  }
  return (
    <section aria-labelledby="invoices-heading" className="mt-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="invoices-heading" className="text-base font-semibold">{t('title')}</h2>
        {canIssue && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'issue' })}>{t('issue')}</Button>}
      </div>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {props.invoices.length === 0
        ? <p className="text-sm text-muted-foreground">{t('empty')}</p>
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_number')}</th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 font-medium
                        sm:table-cell
                      "
                    >
                      {t('col_buyer')}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 font-medium
                        sm:table-cell
                      "
                    >
                      {t('col_date')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_total')}</th>
                    <th scope="col" className="px-4 py-2">
                      <span className="sr-only">
                        {t('col_actions')}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.invoices.map((inv) => {
                    const win = windowOf.get(inv.folioId);
                    const credited = inv.series === 'invoice' && inv.related;
                    return (
                      <Fragment key={inv.id}>
                        <tr
                          className="
                            border-t
                            first:border-t-0
                          "
                        >
                          <td className="px-4 py-2 align-top">
                            <span className="num whitespace-nowrap">{inv.number}</span>
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {inv.series === 'credit_note'
                                ? t('cancels', { number: inv.related ?? '' })
                                : credited ? t('cancelled_by', { number: inv.related ?? '' }) : t('tax_invoice')}
                            </span>
                            {inv.cbms && (
                              <span className="
                                mt-0.5 flex items-center gap-1.5 text-xs
                                text-muted-foreground
                              "
                              >
                                <StatusDot tone={CBMS_TONE[inv.cbms.status]} />
                                {t(`cbms_${inv.cbms.status}`)}
                              </span>
                            )}
                          </td>
                          <td className="
                            hidden px-4 py-2 align-top
                            sm:table-cell
                          "
                          >
                            <span className="block max-w-56 truncate">{inv.buyerName}</span>
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {props.windows.length > 1 && win && `${t('window', { number: win.windowNo })} · `}
                              {inv.buyerPan ? <span className="num">{t('pan', { pan: inv.buyerPan, kind: taxIdKind })}</span> : t('no_pan', { kind: taxIdKind })}
                            </span>
                          </td>
                          <td
                            className="
                              hidden px-4 py-2 align-top whitespace-nowrap
                              sm:table-cell
                            "
                          >
                            <span className="num">{formatAd(inv.issuedBusinessDate, locale)}</span>
                          </td>
                          <td className="px-4 py-2 text-right align-top">
                            <span className={`
                              num whitespace-nowrap
                              ${credited ? 'text-muted-foreground line-through' : ''}
                            `}
                            >
                              {formatMoney(BigInt(inv.totalMinor), props.currency, locale)}
                            </span>
                            {inv.printCount > 0 && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('print_count', { count: inv.printCount })}
                              </span>
                            )}
                          </td>
                          <td
                            className="
                              hidden px-4 py-2 align-top
                              sm:table-cell
                            "
                          >
                            {buttons(inv)}
                          </td>
                        </tr>
                        {/* On a phone the actions get their own line under the row, not a column off-screen */}
                        <tr
                          className="sm:hidden"
                        >
                          <td colSpan={2} className="px-2 pb-2">{buttons(inv)}</td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={sheet !== null} onOpenChange={value => !value && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.mode === 'issue' && props.actions.issue && (
            <IssueForm {...props} issue={props.actions.issue} submissionKey={key} onDone={number => done(t('issued', { number }))} />
          )}
          {sheet?.mode === 'credit' && props.actions.creditNote && (
            <CreditNoteForm {...props} invoice={sheet.invoice} creditNote={props.actions.creditNote} submissionKey={key} onDone={number => done(t('credited', { number, invoice: sheet.invoice.number }))} />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function IssueForm(props: Props & { issue: PropertyAction; submissionKey: string; onDone: (number: string) => void }) {
  const t = useTranslations('Invoices');
  const taxIdKind = useTaxIdKind();
  const [values, setValues] = useState(() => ({ folioId: props.windows[0]!.id, buyerName: '', buyerPan: '' }));
  const target = props.windows.find(w => w.id === values.folioId) ?? props.windows[0]!;
  const form = useActionForm(
    withTaxIdCheck(IssueInvoiceInput, 'buyerPan', taxIdKind),
    input => props.issue({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { number: string }).number),
    {
      explain: field => (field === 'buyerPan' ? t('error_pan', { kind: taxIdKind }) : field === 'folioId' ? t('error_nothing') : undefined),
      summary: errors => (errors.folioId?.[0] === 'nothing_to_invoice' ? t('error_nothing') : undefined),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(values);
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('issue_title')}</SheetTitle>
        <SheetDescription>{t('issue_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        {props.windows.length > 1 && (
          <Field id="inv-window" label={t('window_label')} error={err.folioId}>
            <select id="inv-window" className={selectClass} value={values.folioId} onChange={event => setValues(v => ({ ...v, folioId: event.target.value }))} {...describedBy('inv-window', err.folioId)}>
              {props.windows.map(w => <option key={w.id} value={w.id}>{`${t('window', { number: w.windowNo })} · ${w.payeeName}`}</option>)}
            </select>
          </Field>
        )}
        <Field id="inv-buyer" label={t('buyer_name')} hint={t('buyer_name_hint', { payee: target.payeeName })} error={err.buyerName}>
          <Input id="inv-buyer" autoComplete="off" placeholder={target.payeeName} maxLength={120} value={values.buyerName} onChange={event => setValues(v => ({ ...v, buyerName: event.target.value }))} {...describedBy('inv-buyer', err.buyerName, true)} />
        </Field>
        <Field id="inv-pan" label={t('buyer_pan', { kind: taxIdKind })} hint={target.payeePan ? t('buyer_pan_hint_payee', { pan: target.payeePan }) : t('buyer_pan_hint', { kind: taxIdKind })} error={err.buyerPan}>
          <Input
            id="inv-pan"
            {...TAX_ID_INPUT[taxIdKind]}
            autoComplete="off"
            className="num uppercase"
            placeholder={target.payeePan ?? ''}
            value={values.buyerPan}
            onChange={event => setValues(v => ({ ...v, buyerPan: event.target.value }))}
            {...describedBy('inv-pan', err.buyerPan, true)}
          />
        </Field>
        <p className="text-xs text-muted-foreground">{t('issue_final')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('issuing') : t('confirm_issue')}</Button>
      </SheetFooter>
    </form>
  );
}

function CreditNoteForm(props: Props & { invoice: InvoiceRow; creditNote: PropertyAction; submissionKey: string; onDone: (number: string) => void }) {
  const t = useTranslations('Invoices');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [reason, setReason] = useState('');
  const form = useActionForm(
    CreditNoteInput,
    input => props.creditNote({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { number: string }).number),
    {
      explain: field => (field === 'reason' ? t('error_reason') : undefined),
      summary: errors => (errors.invoiceId?.[0] === 'credited' ? t('error_credited') : undefined),
    },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ invoiceId: props.invoice.id, reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('credit_title', { number: props.invoice.number })}</SheetTitle>
        <SheetDescription>{t('credit_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t('col_buyer')}</dt>
          <dd>{props.invoice.buyerName}</dd>
          <dt className="text-muted-foreground">{t('col_total')}</dt>
          <dd className="num">{formatMoney(BigInt(props.invoice.totalMinor), props.currency, locale)}</dd>
        </dl>
        <Field id="cn-reason" label={t('reason')} error={form.fieldErrors.reason}>
          <textarea id="cn-reason" className={textareaClass} rows={3} maxLength={200} value={reason} onChange={event => setReason(event.target.value)} {...describedBy('cn-reason', form.fieldErrors.reason)} />
        </Field>
        <p className="text-xs text-muted-foreground">{t('credit_final')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" variant="destructive" pending={form.pending}>{form.pending ? t('issuing') : t('confirm_credit')}</Button>
      </SheetFooter>
    </form>
  );
}
