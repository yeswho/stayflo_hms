'use client';

import type { ExpenseStatus, ExpensesView, ExpenseView } from '../queries';
import type { RequestReceiptUpload } from './ExpenseForm';
import type { OpenReceipt } from './ReceiptButton';
import type { Tone } from '@/components/statusTones';
import type { ActionCall, ActionResult } from '@/server/action';
import { ReceiptText } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatStrip } from '@/components/StatStrip';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { formatAd, formatCount, formatInstant } from '@/utils/nepali-date';
import { DecideExpenseInput, ReverseExpenseInput } from '../model';
import { ExpenseForm } from './ExpenseForm';
import { accountsMessage } from './messages';
import { ReceiptButton } from './ReceiptButton';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Sheetful = { mode: 'record' } | { mode: 'detail'; id: string } | { mode: 'reject'; id: string } | null;

const TONE: Record<ExpenseStatus, Tone> = { recorded: 'neutral', approved: 'neutral', waiting: 'warn', rejected: 'danger', reversed: 'neutral' };
const th = 'px-4 py-2 font-medium';
const hideSm = `
  hidden
  sm:table-cell
`;
const hideMd = `
  hidden
  md:table-cell
`;

/** Counts on the day's spending: recorded and approved expenses, less those reversed since (ADR-043). */
const counts = (e: ExpenseView) => e.status === 'recorded' || e.status === 'approved';

/**
 * Finance → Expenses (Unit 15.2, FR-28.2): a business day's quick expenses with what they came to and what
 * left the cash drawer, every expense waiting for a manager, and filters by category, method and recorder.
 * Recording, the detail (with its receipt and a reversal) and a rejection open in the side sheet.
 */
export function Expenses(props: {
  view: ExpensesView;
  businessDate: string;
  currency: string;
  /** The property's time zone, for the time each expense was recorded. */
  timezone: string;
  userId: string;
  property: { propertySlug: string; propertyId: string };
  canApprove: boolean;
  /** Null without expense.record. */
  record: PropertyAction | null;
  /** Null without expense.approve. */
  decide: PropertyAction | null;
  reverse: PropertyAction | null;
  requestUpload: RequestReceiptUpload | null;
  openReceipt: OpenReceipt;
}) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState({ categoryId: '', method: '', recordedBy: '' });
  const [deciding, setDeciding] = useState<string | null>(null);
  const [decideError, setDecideError] = useState<string | null>(null);
  const money = (minor: string | bigint) => formatMoney(BigInt(minor), props.currency, locale);
  const { day, waiting } = props.view;
  const isToday = props.view.date === props.businessDate;
  const spent = day.filter(counts).reduce((sum, e) => sum + BigInt(e.totalMinor), 0n);
  const cash = day.filter(e => counts(e) && e.method === 'cash').reduce((sum, e) => sum + BigInt(e.totalMinor), 0n);
  const vat = day.filter(counts).reduce((sum, e) => sum + BigInt(e.vatMinor), 0n);
  const waitingTotal = waiting.reduce((sum, e) => sum + BigInt(e.totalMinor), 0n);
  const recorders = [...new Map(day.map(e => [e.recordedById, e.recordedBy])).entries()];
  const shown = day.filter(e => (!filter.categoryId || e.categoryId === filter.categoryId)
    && (!filter.method || e.method === filter.method)
    && (!filter.recordedBy || e.recordedById === filter.recordedBy));
  const filtered = filter.categoryId !== '' || filter.method !== '' || filter.recordedBy !== '';
  const all = [...waiting, ...day];
  const chosen = sheet && sheet.mode !== 'record' ? all.find(e => e.id === sheet.id) ?? null : null;
  const categoryOf = (e: Pick<ExpenseView, 'category' | 'categoryNe'>) => (locale === 'ne' && e.categoryNe ? e.categoryNe : e.category);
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
  const approve = async (e: ExpenseView) => {
    if (!props.decide) {
      return;
    }
    setDeciding(e.id);
    setDecideError(null);
    const result = await props.decide({ ...props.property, input: { expenseId: e.id, approved: true, reason: '' }, idempotencyKey: crypto.randomUUID() });
    setDeciding(null);
    if (result.ok) {
      done(t('approved_notice', { amount: money(e.totalMinor), name: e.description ?? e.payee ?? categoryOf(e) }));
    } else {
      setDecideError(result.error.fieldErrors?.expenseId?.[0] === 'decided' ? t('error_decided') : accountsMessage(result.error.fieldErrors?.accounts, tp) ?? t('error_generic'));
    }
  };
  const recordButton = props.record && isToday && props.view.categories.length > 0 && (
    <Button type="button" size="sm" onClick={() => open({ mode: 'record' })}>{t('record')}</Button>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="x-date">{t('day')}</Label>
            <Input id="x-date" name="date" type="date" className="w-40 num" defaultValue={props.view.date} max={props.businessDate} required />
          </div>
          <Button type="submit" variant="outline">{t('show')}</Button>
        </form>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
          {recordButton}
        </div>
      </div>

      <StatStrip
        label={t('summary_label', { date: formatAd(props.view.date, locale) })}
        stats={[
          { label: t('stat_spent'), value: money(spent), hint: t('stat_spent_hint', { count: day.filter(counts).length, n: formatCount(day.filter(counts).length, locale) }) },
          { label: t('stat_cash'), value: money(cash), hint: t('stat_cash_hint') },
          { label: t('stat_vat'), value: money(vat), hint: t('stat_vat_hint') },
          {
            label: t('stat_waiting'),
            value: money(waitingTotal),
            hint: waiting.length > 0 ? <span className="text-signal-warn">{t('stat_waiting_hint', { count: waiting.length, n: formatCount(waiting.length, locale) })}</span> : t('stat_waiting_none'),
          },
        ]}
      />

      {waiting.length > 0 && (
        <section aria-labelledby="x-waiting-title" className="space-y-2">
          <div>
            <h2 id="x-waiting-title" className="text-sm font-medium">{t('waiting_title')}</h2>
            <p className="text-xs text-muted-foreground">
              {props.canApprove ? t('waiting_hint_approver', { limit: money(props.view.limitMinor) }) : t('waiting_hint', { limit: money(props.view.limitMinor) })}
            </p>
          </div>
          {decideError && <p role="alert" className="text-sm text-destructive">{decideError}</p>}
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('waiting_title')}</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  <th scope="col" className={cn(th, hideSm)}>{tp('col_date')}</th>
                  <th scope="col" className={th}>{t('col_expense')}</th>
                  <th scope="col" className={cn(th, hideMd)}>{t('col_recorded_by')}</th>
                  <th scope="col" className={cn(th, 'text-right')}>{tp('col_amount')}</th>
                  {props.decide && (
                    <th scope="col" className={th}>
                      <span className="sr-only">
                        {tp('col_actions')}
                      </span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y">
                {waiting.map(e => (
                  <tr key={e.id}>
                    <td className={cn(`
                      px-4 py-2 num whitespace-nowrap text-muted-foreground
                    `, hideSm)}
                    >
                      {formatAd(e.businessDate, locale)}
                    </td>
                    <td className="px-4 py-2">
                      <ExpenseName e={e} category={categoryOf(e)} onOpen={() => open({ mode: 'detail', id: e.id })} />
                      {/* On a phone the date column is hidden: the date moves under the name */}
                      <span className="
                        mt-0.5 block num text-xs text-muted-foreground
                        sm:hidden
                      "
                      >
                        {formatAd(e.businessDate, locale)}
                      </span>
                    </td>
                    <td className={cn('px-4 py-2 text-muted-foreground', hideMd)}>{e.recordedBy}</td>
                    <td className="px-4 py-2 text-right num whitespace-nowrap">{money(e.totalMinor)}</td>
                    {props.decide && (
                      <td className="px-2 py-1 text-right whitespace-nowrap">
                        {/* Stacked on a phone so both fit beside the amount */}
                        <div className="
                          flex flex-col items-end gap-1
                          sm:flex-row sm:justify-end
                        "
                        >
                          <Button type="button" size="sm" variant="outline" pending={deciding === e.id} disabled={deciding !== null} aria-label={t('approve_label', { amount: money(e.totalMinor), name: e.description ?? e.payee ?? categoryOf(e) })} onClick={() => approve(e)}>
                            {t('approve')}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={deciding !== null}
                            aria-label={t('reject_label', { amount: money(e.totalMinor), name: e.description ?? e.payee ?? categoryOf(e) })}
                            onClick={() => open({ mode: 'reject', id: e.id })}
                          >
                            {t('reject')}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="x-day-title" className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="x-day-title" className="text-sm font-medium">
            {isToday ? t('day_title_today') : t('day_title', { date: formatAd(props.view.date, locale) })}
          </h2>
          {day.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <FilterSelect id="x-f-category" label={t('filter_category')} value={filter.categoryId} onChange={categoryId => setFilter(f => ({ ...f, categoryId }))}>
                {[...new Map(day.map(e => [e.categoryId, categoryOf(e)])).entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </FilterSelect>
              <FilterSelect id="x-f-method" label={t('filter_method')} value={filter.method} onChange={method => setFilter(f => ({ ...f, method }))}>
                {(['cash', 'bank', 'other'] as const).map(m => <option key={m} value={m}>{tp(`method_${m}`)}</option>)}
              </FilterSelect>
              {recorders.length > 1 && (
                <FilterSelect id="x-f-recorder" label={t('filter_recorded_by')} value={filter.recordedBy} onChange={recordedBy => setFilter(f => ({ ...f, recordedBy }))}>
                  {recorders.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </FilterSelect>
              )}
            </div>
          )}
        </div>
        {day.length === 0
          ? (
              <EmptyState
                icon={ReceiptText}
                title={isToday ? t('empty_title') : t('empty_title_day')}
                description={isToday ? t('empty_body') : undefined}
                action={recordButton}
              />
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('day_title', { date: formatAd(props.view.date, locale) })}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th scope="col" className={cn(th, hideSm)}>{t('col_time')}</th>
                      <th scope="col" className={th}>{t('col_expense')}</th>
                      <th scope="col" className={cn(th, hideMd)}>{tp('col_method')}</th>
                      <th scope="col" className={cn(th, hideMd)}>{t('col_recorded_by')}</th>
                      <th scope="col" className={cn(th, hideSm)}>{t('col_status')}</th>
                      <th scope="col" className={cn(th, 'text-right')}>{tp('col_amount')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {shown.map(e => (
                      <tr
                        key={e.id}
                        className={cn('hover:bg-accent', !counts(e) && `
                          text-muted-foreground
                        `)}
                      >
                        <td className={cn('px-4 py-2 num text-muted-foreground', hideSm)}>
                          {formatInstant(e.createdAt, locale, props.timezone, 'time')}
                        </td>
                        <td className="px-4 py-2">
                          <ExpenseName e={e} category={categoryOf(e)} onOpen={() => open({ mode: 'detail', id: e.id })} />
                          <span className="
                            mt-0.5 block
                            sm:hidden
                          "
                          >
                            <StatusBadge tone={TONE[e.status]}>{t(`status_${e.status}`)}</StatusBadge>
                          </span>
                        </td>
                        <td className={cn('px-4 py-2 text-muted-foreground', hideMd)}>{tp(`method_${e.method}`)}</td>
                        <td className={cn('px-4 py-2 text-muted-foreground', hideMd)}>{e.recordedBy}</td>
                        <td className={cn('px-4 py-2', hideSm)}><StatusBadge tone={TONE[e.status]}>{t(`status_${e.status}`)}</StatusBadge></td>
                        <td className={cn('px-4 py-2 text-right num', (e.status === 'reversed' || e.status === 'rejected') && `
                          line-through
                        `)}
                        >
                          {money(e.totalMinor)}
                        </td>
                      </tr>
                    ))}
                    {shown.length === 0 && (
                      <tr>
                        <td
                          colSpan={6}
                          className="
                            px-4 py-6 text-center text-muted-foreground
                          "
                        >
                          {t('filter_none')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {filtered && shown.length > 0 && (
                    <tfoot className="border-t">
                      <tr>
                        <th
                          scope="row"
                          colSpan={5}
                          className="
                            px-4 py-2 text-left text-xs font-medium
                            text-muted-foreground
                          "
                        >
                          {t('filter_total')}
                        </th>
                        <td className="px-4 py-2 text-right num font-medium">{money(shown.filter(counts).reduce((sum, e) => sum + BigInt(e.totalMinor), 0n))}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            )}
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.mode === 'record' && props.record && (
            <ExpenseForm
              view={props.view}
              currency={props.currency}
              canApprove={props.canApprove}
              property={props.property}
              record={props.record}
              requestUpload={props.requestUpload}
              submissionKey={key}
              onDone={result => done(result.needsApproval ? t('sent_notice', { amount: money(result.totalMinor) }) : t('recorded_notice', { amount: money(result.totalMinor) }))}
            />
          )}
          {sheet?.mode === 'detail' && chosen && (
            <ExpenseDetail
              e={chosen}
              category={categoryOf(chosen)}
              currency={props.currency}
              property={props.property}
              // An approver reverses any; whoever recorded one reverses it the same business day (the service decides)
              reverse={props.reverse && (chosen.status === 'recorded' || chosen.status === 'approved') && (props.canApprove || (chosen.recordedById === props.userId && chosen.businessDate === props.businessDate)) ? props.reverse : null}
              openReceipt={props.openReceipt}
              submissionKey={key}
              onDone={() => done(t('reversed_notice', { amount: money(chosen.totalMinor) }))}
            />
          )}
          {sheet?.mode === 'reject' && chosen && props.decide && (
            <RejectForm
              e={chosen}
              category={categoryOf(chosen)}
              currency={props.currency}
              property={props.property}
              decide={props.decide}
              submissionKey={key}
              onDone={() => done(t('rejected_notice', { amount: money(chosen.totalMinor) }))}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** Who was paid (or the category when no one was named), over the category; opens the expense. */
function ExpenseName(props: { e: ExpenseView; category: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={props.onOpen}
      className="
        text-left underline-offset-4
        hover:underline
        focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-ring
      "
    >
      {/* What it was for; older expenses without one fall back to who was paid, then the category */}
      <span className="block font-medium">{props.e.description ?? props.e.payee ?? props.category}</span>
      {(props.e.description || props.e.payee) && (
        <span className="block text-xs text-muted-foreground">
          {(props.e.description ? [props.category, props.e.payee] : [props.category]).filter(Boolean).join(' · ')}
        </span>
      )}
    </button>
  );
}

function FilterSelect(props: { id: string; label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  const t = useTranslations('Expenses');
  return (
    <div className="space-y-1">
      <Label htmlFor={props.id} className="text-xs text-muted-foreground">{props.label}</Label>
      <select
        id={props.id}
        className={cn(selectClass, `h-8 w-auto min-w-32 py-0 text-xs`)}
        value={props.value}
        onChange={event => props.onChange(event.target.value)}
      >
        <option value="">{t('filter_all')}</option>
        {props.children}
      </select>
    </div>
  );
}

function Facts(props: { e: ExpenseView; category: string; currency: string }) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const row = (label: string, value: React.ReactNode, num = false) => (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('text-right', num && 'num')}>{value}</dd>
    </>
  );
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
      {row(tp('total'), <span className="font-medium">{money(props.e.totalMinor)}</span>, true)}
      {props.e.vatMinor !== '0' && row(tp('vat'), money(props.e.vatMinor), true)}
      {props.e.description && row(t('description'), props.e.description)}
      {row(t('category'), props.category)}
      {row(t('method'), tp(`method_${props.e.method}`))}
      {props.e.payee && row(t('payee'), props.e.payee)}
      {props.e.payeeTaxId && row(tp('tax_id', { kind: taxIdKind }), props.e.payeeTaxId, true)}
      {props.e.reference && row(tp('reference'), props.e.reference, true)}
      {props.e.note && row(tp('note'), props.e.note)}
      {row(t('col_recorded_by'), props.e.recordedBy)}
      {row(tp('col_date'), formatAd(props.e.businessDate, locale), true)}
    </dl>
  );
}

/** An expense's facts and receipt, with its reversal (a reason, then the entry is reversed) where allowed. */
function ExpenseDetail(props: {
  e: ExpenseView;
  category: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  reverse: PropertyAction | null;
  openReceipt: OpenReceipt;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const [reason, setReason] = useState('');
  const form = useActionForm(
    ReverseExpenseInput,
    input => props.reverse!({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: (field, reason) => (field === 'reason' ? tp('error_reason') : field === 'expenseId' ? (reason === 'reversed' ? t('error_already_reversed') : reason === 'not_yours' ? t('error_not_yours') : t('error_generic')) : undefined),
      detailKeys: ['accounts'],
      summary: fieldErrors => accountsMessage(fieldErrors.accounts, tp),
    },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ expenseId: props.e.id, reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{props.e.description ?? props.e.payee ?? props.category}</SheetTitle>
        <SheetDescription>
          <StatusBadge tone={TONE[props.e.status]}>{t(`status_${props.e.status}`)}</StatusBadge>
          {props.e.reason && <span className="mt-2 block">{t('reason_was', { reason: props.e.reason })}</span>}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Facts e={props.e} category={props.category} currency={props.currency} />
        {props.e.receiptKey && <ReceiptButton propertySlug={props.property.propertySlug} storageKey={props.e.receiptKey} open={props.openReceipt} label={t('receipt_view')} />}
        {props.reverse && (
          <div className="space-y-3 border-t pt-4">
            <p className="text-sm text-muted-foreground">{t('reverse_explain')}</p>
            <Field id="x-reverse-reason" label={tp('reason')} error={form.fieldErrors.reason} required>
              <textarea id="x-reverse-reason" rows={2} className={textareaClass} value={reason} aria-required="true" onChange={event => setReason(event.target.value)} {...describedBy('x-reverse-reason', form.fieldErrors.reason)} />
            </Field>
          </div>
        )}
      </div>
      {props.reverse && (
        <SheetFooter className="border-t px-5 py-4">
          {(form.message || form.fieldErrors.expenseId) && (
            <p
              role="alert"
              className="text-sm text-destructive"
            >
              {form.message ?? form.fieldErrors.expenseId}
            </p>
          )}
          <Button type="submit" variant="destructive" pending={form.pending}>{form.pending ? tp('saving') : t('reverse')}</Button>
        </SheetFooter>
      )}
    </form>
  );
}

function RejectForm(props: {
  e: ExpenseView;
  category: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  decide: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const [reason, setReason] = useState('');
  const form = useActionForm(
    DecideExpenseInput,
    input => props.decide({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    { explain: (field, reason) => (field === 'reason' ? tp('error_reason') : field === 'expenseId' ? (reason === 'decided' ? t('error_decided') : t('error_generic')) : undefined) },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ expenseId: props.e.id, approved: false, reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('reject_title')}</SheetTitle>
        <SheetDescription>{t('reject_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Facts e={props.e} category={props.category} currency={props.currency} />
        <Field id="x-reject-reason" label={tp('reason')} hint={t('reject_reason_hint')} error={form.fieldErrors.reason} required>
          <textarea id="x-reject-reason" rows={2} className={textareaClass} value={reason} aria-required="true" onChange={event => setReason(event.target.value)} {...describedBy('x-reject-reason', form.fieldErrors.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {(form.message || form.fieldErrors.expenseId) && (
          <p
            role="alert"
            className="text-sm text-destructive"
          >
            {form.message ?? form.fieldErrors.expenseId}
          </p>
        )}
        <Button type="submit" variant="destructive" pending={form.pending}>{form.pending ? tp('saving') : t('reject')}</Button>
      </SheetFooter>
    </form>
  );
}
