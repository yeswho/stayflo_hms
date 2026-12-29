'use client';

import type { CompanyAccountDetail as Detail, OpenItemView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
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
import { bpsToPercent, formatMoney, toDecimalString } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';
import { AR_METHODS, RecordArPaymentInput, WriteOffInput } from '../model';
import { AccountForm } from './AccountForm';
import { AgingStrip } from './CompanyAccounts';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Sheetful = { mode: 'edit' } | { mode: 'pay' } | { mode: 'write_off'; item: OpenItemView } | null;

const th = 'px-4 py-2 font-medium';

/**
 * One company account (Unit 11.3): what it owes by age, its open items oldest first (each links to the
 * stay or house account it came from), payments and write-offs. Payments, write-offs and edits happen in
 * side sheets; a statement is printed from the browser or emailed as a PDF.
 */
export function CompanyAccountDetail(props: {
  detail: Detail;
  currency: string;
  property: PropertyRef;
  /** Each null without its permission. */
  actions: { save: PropertyAction | null; pay: PropertyAction | null; writeOff: PropertyAction | null; sendStatement: PropertyAction | null };
  /** The partner portal's section (Unit 12.2), from the partners feature; none for an OTA. */
  portal?: React.ReactNode;
}) {
  const t = useTranslations('CityLedger');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { account, items, payments, writeOffs } = props.detail;
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  // What a payment can clear: an agency pays its items net of the commission it keeps (Unit 12.2)
  const payable = BigInt(account.balanceMinor) - items.reduce((sum, item) => sum + BigInt(item.creditMinor), 0n);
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
  const methodWord = (method: string) => t(`method_${method}` as 'method_bank');
  const statementHref = `/dashboard/${props.property.propertySlug}/city-ledger/${account.id}/statement`;
  const send = () => {
    setNotice(null);
    setSendError(null);
    startSending(async () => {
      const result = await props.actions.sendStatement!({ ...props.property, input: { companyAccountId: account.id }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        setNotice(t('statement_sent', { email: (result.data as { to: string }).to }));
      } else {
        setSendError(result.error.fieldErrors?.email ? t('error_no_email') : t('error_generic'));
      }
    });
  };
  const source = (item: OpenItemView) => (item.folio.reservationId
    ? { href: `/dashboard/${props.property.propertySlug}/reservations/${item.folio.reservationId}`, label: item.folio.confirmationNo ?? t('stay') }
    : { href: `/dashboard/${props.property.propertySlug}/house-accounts/${item.folio.id}`, label: t('house_account') });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t('tax_id', { kind: taxIdKind })}</dt>
          <dd className="num">{account.taxId ?? '—'}</dd>
          <dt className="text-muted-foreground">{t('terms')}</dt>
          <dd>{t('terms_days', { count: account.paymentTermsDays, days: formatCount(account.paymentTermsDays, locale) })}</dd>
          <dt className="text-muted-foreground">{t('credit_limit_short')}</dt>
          <dd className="num">{account.creditLimitMinor === null ? t('no_limit') : money(account.creditLimitMinor)}</dd>
          {account.kind === 'agency' && (
            <>
              <dt className="text-muted-foreground">{t('commission')}</dt>
              <dd className="num">{t('commission_value', { percent: bpsToPercent(account.commissionBps) })}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{t('email')}</dt>
          <dd className="break-all">{account.email ?? '—'}</dd>
          {account.contactName && (
            <>
              <dt className="text-muted-foreground">{t('contact')}</dt>
              <dd>{account.contactName}</dd>
            </>
          )}
        </dl>
        <div className="flex flex-wrap gap-2">
          {props.actions.pay && payable > 0n && <Button type="button" size="sm" onClick={() => open({ mode: 'pay' })}>{t('record_payment')}</Button>}
          {props.actions.sendStatement && (
            <Button type="button" size="sm" variant="outline" pending={sending} disabled={!account.email} title={account.email ? undefined : t('error_no_email')} onClick={send}>
              {sending ? t('sending') : t('email_statement')}
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <a href={statementHref} target="_blank" rel="noopener">{t('print_statement')}</a>
          </Button>
          {props.actions.save && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'edit' })}>{t('edit')}</Button>}
        </div>
      </div>
      {(notice || sendError) && (
        <p
          role={sendError ? 'alert' : 'status'}
          className={cn('text-sm', sendError
            ? `text-destructive`
            : `text-muted-foreground`)}
        >
          {sendError ?? notice}
        </p>
      )}

      <AgingStrip aging={props.detail.aging} overdueMinor={account.overdueMinor} currency={props.currency} label={t('aging_label_account', { name: account.name })} />

      <section aria-labelledby="open-items" className="space-y-2">
        <h2 id="open-items" className="text-base font-semibold">{t('open_items')}</h2>
        {items.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_open_items')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('open_items')}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden
                          sm:table-cell
                        `)}
                      >
                        {t('col_billed')}
                      </th>
                      <th scope="col" className={th}>{t('col_reference')}</th>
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
                        {t('col_age')}
                      </th>
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden text-right
                          lg:table-cell
                        `)}
                      >
                        {t('col_amount')}
                      </th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_open')}</th>
                      {props.actions.writeOff && (
                        <th
                          scope="col"
                          className={cn(th, `
                            hidden
                            sm:table-cell
                          `)}
                        >
                          <span className="sr-only">
                            {t('col_actions')}
                          </span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {items.map((item) => {
                      const from = source(item);
                      return (
                        <tr key={item.id} className="align-top">
                          <td className="
                            hidden px-4 py-2 num whitespace-nowrap
                            sm:table-cell
                          "
                          >
                            {formatAd(item.businessDate, locale)}
                          </td>
                          <td className="px-4 py-2">
                            <span className="
                              block num text-xs text-muted-foreground
                              sm:hidden
                            "
                            >
                              {formatAd(item.businessDate, locale)}
                            </span>
                            {/* Each part (the guest, an invoice number) stays whole when the line wraps */}
                            <span className="block">
                              {item.description.split(' · ').flatMap((part, i, parts) => [
                                i > 0 ? ' ' : null,
                                <span key={part} className="whitespace-nowrap">{i < parts.length - 1 ? `${part} ·` : part}</span>,
                              ])}
                            </span>
                            <Link
                              href={from.href}
                              className="
                                text-xs text-muted-foreground underline-offset-4
                                hover:text-foreground hover:underline
                                focus-visible:outline-2
                                focus-visible:outline-offset-2
                                focus-visible:outline-ring
                              "
                            >
                              <span className={item.folio.confirmationNo ? 'num' : undefined}>{from.label}</span>
                            </Link>
                            {item.overdue && (
                              <span className="
                                mt-1 block
                                sm:hidden
                              "
                              >
                                <StatusBadge tone="danger">{t('overdue')}</StatusBadge>
                              </span>
                            )}
                          </td>
                          <td className="
                            hidden px-4 py-2
                            sm:table-cell
                          "
                          >
                            <span className="num whitespace-nowrap">{formatAd(item.dueDate, locale)}</span>
                            {item.overdue && <span className="mt-1 block"><StatusBadge tone="danger">{t('overdue')}</StatusBadge></span>}
                          </td>
                          <td className="
                            hidden px-4 py-2 text-right num
                            text-muted-foreground
                            md:table-cell
                          "
                          >
                            {t('age_days', { days: formatCount(item.ageDays, locale) })}
                          </td>
                          <td className="
                            hidden px-4 py-2 text-right num
                            text-muted-foreground
                            lg:table-cell
                          "
                          >
                            {money(item.amountMinor)}
                          </td>
                          <td className="px-4 py-2 text-right">
                            <span className="block num whitespace-nowrap">{money(item.openMinor)}</span>
                            {BigInt(item.creditMinor) > 0n && (
                              <span className="
                                block text-xs whitespace-nowrap
                                text-muted-foreground
                              "
                              >
                                {t('less_commission', { amount: money(item.creditMinor) })}
                              </span>
                            )}
                            {props.actions.writeOff && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="
                                  mt-1 -mr-3
                                  sm:hidden
                                "
                                onClick={() => open({ mode: 'write_off', item })}
                                aria-label={t('write_off_item', { description: item.description })}
                              >
                                {t('write_off')}
                              </Button>
                            )}
                          </td>
                          {props.actions.writeOff && (
                            <td className="
                              hidden px-2 py-1 text-right
                              sm:table-cell
                            "
                            >
                              <Button type="button" size="sm" variant="ghost" onClick={() => open({ mode: 'write_off', item })} aria-label={t('write_off_item', { description: item.description })}>
                                {t('write_off')}
                              </Button>
                            </td>
                          )}
                        </tr>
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
                        {t('col_items')}
                      </th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {payments.map(p => (
                      <tr key={p.id}>
                        <td className="px-4 py-2 num whitespace-nowrap">{formatAd(p.businessDate, locale)}</td>
                        <td className="px-4 py-2">
                          {methodWord(p.method)}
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
                          {formatCount(p.items, locale)}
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

      {writeOffs.length > 0 && (
        <section aria-labelledby="write-offs" className="space-y-2">
          <h2 id="write-offs" className="text-base font-semibold">{t('write_offs')}</h2>
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('write_offs')}</caption>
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
                    {t('col_expense')}
                  </th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {writeOffs.map(w => (
                  <tr key={w.id}>
                    <td className="px-4 py-2 num whitespace-nowrap">{formatAd(w.businessDate, locale)}</td>
                    <td className="px-4 py-2">{w.reason}</td>
                    <td className="
                      hidden px-4 py-2 text-muted-foreground
                      sm:table-cell
                    "
                    >
                      {w.account}
                    </td>
                    <td className="px-4 py-2 text-right num whitespace-nowrap">{money(w.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {props.portal}

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.mode === 'edit' && props.actions.save && (
            <AccountForm account={account} currency={props.currency} property={props.property} save={props.actions.save} submissionKey={key} onDone={() => done(t('saved'))} />
          )}
          {sheet?.mode === 'pay' && props.actions.pay && (
            <PaymentForm accountId={account.id} owedMinor={payable.toString()} currency={props.currency} property={props.property} pay={props.actions.pay} submissionKey={key} onDone={amount => done(t('payment_recorded', { amount }))} />
          )}
          {sheet?.mode === 'write_off' && props.actions.writeOff && (
            <WriteOffForm item={sheet.item} accounts={props.detail.expenseAccounts} currency={props.currency} property={props.property} writeOff={props.actions.writeOff} submissionKey={key} onDone={amount => done(t('written_off', { amount }))} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

// A bank transfer needs its reference (the server checks it again): caught before anything is sent
const PAYMENT_FORM = RecordArPaymentInput.superRefine((value, issues) => {
  if (value.method === 'bank' && !value.reference) {
    issues.addIssue({ code: 'custom', path: ['reference'], message: 'required' });
  }
});

function PaymentForm(props: { accountId: string; owedMinor: string; currency: string; property: PropertyRef; pay: PropertyAction; submissionKey: string; onDone: (amount: string) => void }) {
  const t = useTranslations('CityLedger');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const owed = formatMoney(BigInt(props.owedMinor), props.currency, locale);
  const [values, setValues] = useState(() => ({ method: 'bank' as (typeof AR_METHODS)[number], amount: toDecimalString(BigInt(props.owedMinor), props.currency), reference: '' }));
  const form = useActionForm(
    PAYMENT_FORM,
    input => props.pay({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone(formatMoney(BigInt((result.data as { amountMinor: string }).amountMinor), props.currency, locale)),
    {
      explain: (field, reason) => (field === 'amount'
        ? (reason === 'over_balance' ? t('error_over_balance', { owed }) : t('error_amount'))
        : field === 'reference' ? t('error_reference') : undefined),
      // An agency's commission is written off to Commissions: the chart of accounts must still have it
      detailKeys: ['accounts'],
      summary: fieldErrors => (fieldErrors.accounts?.[0] === 'no_commissions' ? t('error_no_commissions', { code: fieldErrors.accounts[1] ?? '' }) : undefined),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ companyAccountId: props.accountId, ...values, allocations: null });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('payment_title')}</SheetTitle>
        <SheetDescription>{t('payment_description', { owed })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="ar-method" label={t('method')}>
          <select id="ar-method" className={selectClass} value={values.method} onChange={event => setValues(v => ({ ...v, method: event.target.value as typeof v.method }))}>
            {AR_METHODS.map(method => <option key={method} value={method}>{t(`method_${method}`)}</option>)}
          </select>
        </Field>
        <Field id="ar-amount" label={t('amount', { currency: props.currency })} hint={t('amount_hint')} error={err.amount} required>
          <Input id="ar-amount" inputMode="decimal" className="num" value={values.amount} aria-required="true" onChange={event => setValues(v => ({ ...v, amount: event.target.value }))} {...describedBy('ar-amount', err.amount, true)} />
        </Field>
        <Field id="ar-ref" label={t('reference')} hint={values.method === 'bank' ? t('reference_hint_bank') : t('reference_hint')} error={err.reference} required={values.method === 'bank'}>
          <Input id="ar-ref" className="num" value={values.reference} aria-required={values.method === 'bank'} onChange={event => setValues(v => ({ ...v, reference: event.target.value }))} {...describedBy('ar-ref', err.reference, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('record_payment')}</Button>
      </SheetFooter>
    </form>
  );
}

function WriteOffForm(props: { item: OpenItemView; accounts: Detail['expenseAccounts']; currency: string; property: PropertyRef; writeOff: PropertyAction; submissionKey: string; onDone: (amount: string) => void }) {
  const t = useTranslations('CityLedger');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const open = formatMoney(BigInt(props.item.openMinor), props.currency, locale);
  // Bad debts by default (seeded as 5200 since Unit 11.3), else the first expense account
  const preferred = props.accounts.find(a => a.code === '5200') ?? props.accounts[0];
  const [values, setValues] = useState(() => ({ accountId: preferred?.id ?? '', amount: toDecimalString(BigInt(props.item.openMinor), props.currency), reason: '' }));
  const form = useActionForm(
    WriteOffInput,
    input => props.writeOff({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone(formatMoney(BigInt((result.data as { amountMinor: string }).amountMinor), props.currency, locale)),
    {
      explain: (field, reason) => ({
        amount: reason === 'over_item' ? t('error_over_item', { open }) : t('error_amount'),
        accountId: t('error_expense'),
        reason: t('error_reason'),
      } as Record<string, string>)[field],
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ itemId: props.item.id, ...values });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('write_off_title')}</SheetTitle>
        <SheetDescription>{t('write_off_description', { description: props.item.description, open })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="wo-amount" label={t('amount', { currency: props.currency })} error={err.amount} required>
          <Input id="wo-amount" inputMode="decimal" className="num" value={values.amount} aria-required="true" onChange={event => setValues(v => ({ ...v, amount: event.target.value }))} {...describedBy('wo-amount', err.amount)} />
        </Field>
        <Field id="wo-account" label={t('expense_account')} hint={t('expense_account_hint')} error={err.accountId} required>
          <select id="wo-account" className={selectClass} value={values.accountId} aria-required="true" onChange={event => setValues(v => ({ ...v, accountId: event.target.value }))} {...describedBy('wo-account', err.accountId, true)}>
            {props.accounts.map(a => <option key={a.id} value={a.id}>{`${a.code} · ${a.name}`}</option>)}
          </select>
        </Field>
        <Field id="wo-reason" label={t('reason')} hint={t('reason_hint')} error={err.reason} required>
          <Input id="wo-reason" value={values.reason} aria-required="true" onChange={event => setValues(v => ({ ...v, reason: event.target.value }))} {...describedBy('wo-reason', err.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" variant="destructive" pending={form.pending}>{form.pending ? t('saving') : t('write_off')}</Button>
      </SheetFooter>
    </form>
  );
}
