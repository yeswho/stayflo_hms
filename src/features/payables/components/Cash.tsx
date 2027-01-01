'use client';

import type { CashCountView, CashView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { Banknote } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatStrip } from '@/components/StatStrip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, minorDigits, toMinor } from '@/utils/money';
import { formatAd, formatCount, formatInstant } from '@/utils/nepali-date';
import { CountCashInput, TransferCashInput } from '../model';
import { accountsMessage } from './messages';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Sheetful = 'count' | 'transfer' | null;

const th = 'px-4 py-2 font-medium';
const hideSm = `
  hidden
  sm:table-cell
`;

/** A signed difference's colour: short is an error, over is plain. */
const differenceTone = (minor: string) => (BigInt(minor) < 0n ? 'text-destructive' : '');

const signed = (minor: string, money: (m: string | bigint) => string) => {
  const v = BigInt(minor);
  return v === 0n ? money(0n) : `${v > 0n ? '+' : '−'}${money(v < 0n ? -v : v)}`;
};

/**
 * Finance → Cash (Unit 15.3, FR-28.3): what the drawer should hold and where it came from since the last
 * count, today's count (by note or as a total, in the side sheet), cash to and from the bank, and the recent
 * counts and transfers.
 */
export function Cash(props: {
  view: CashView;
  currency: string;
  timezone: string;
  property: { propertySlug: string; propertyId: string };
  count: PropertyAction | null;
  transfer: PropertyAction | null;
}) {
  const t = useTranslations('Cash');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { view } = props;
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID());
  const [notice, setNotice] = useState<string | null>(null);
  const money = (minor: string | bigint) => formatMoney(BigInt(minor), props.currency, locale);
  const time = (iso: string) => formatInstant(iso, locale, props.timezone, 'time');
  const open = (next: Sheetful) => {
    setSubmissionKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  const first = view.last === null;
  const since = view.last ? t('since', { date: formatAd(view.last.businessDate, locale), time: time(view.last.countedAt) }) : t('since_none');

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-2">
        {props.count && !view.today && <Button type="button" onClick={() => open('count')}>{first ? t('count_first') : t('count')}</Button>}
        {props.transfer && <Button type="button" variant="outline" onClick={() => open('transfer')}>{t('transfer')}</Button>}
        {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      </div>

      {view.today && <TodayNote count={view.today} money={money} time={time} />}

      <StatStrip
        label={t('summary')}
        stats={first
          ? [
              { label: t('stat_expected'), value: '—', hint: t('stat_expected_first') },
              { label: t('stat_in'), value: money(view.inMinor), hint: t('stat_all_hint') },
              { label: t('stat_out'), value: money(view.outMinor), hint: t('stat_all_hint') },
              { label: t('stat_banked'), value: money(view.bankedMinor), hint: t('stat_all_hint') },
            ]
          : [
              { label: t('stat_expected'), value: money(view.expectedMinor), hint: since },
              { label: t('stat_in'), value: money(view.inMinor), hint: t('stat_in_hint') },
              { label: t('stat_out'), value: money(view.outMinor), hint: t('stat_out_hint') },
              { label: t('stat_banked'), value: money(view.bankedMinor), hint: t('stat_banked_hint') },
            ]}
      />

      {!first && (
        <section aria-labelledby="cash-parts" className="space-y-2">
          <div>
            <h2 id="cash-parts" className="text-sm font-medium">{t('parts_title')}</h2>
            <p className="text-sm text-muted-foreground">{t('parts_description')}</p>
          </div>
          <div className="max-w-xl overflow-hidden rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('parts_title')}</caption>
              <tbody className="divide-y">
                <PartRow label={t('part_opening', { date: formatAd(view.last!.businessDate, locale) })} value={money(view.openingMinor)} />
                <PartRow sign="+" label={t('part_guest')} value={money(view.parts.guestPaymentsMinor)} />
                <PartRow sign="+" label={t('part_company')} value={money(view.parts.companyPaymentsMinor)} />
                <PartRow sign="+" label={t('part_reversed')} value={money(view.parts.expensesReversedMinor)} />
                <PartRow sign="+" label={t('part_withdrawn')} value={money(view.parts.withdrawalsMinor)} />
                <PartRow sign="−" label={t('part_refunds')} value={money(view.parts.refundsMinor)} />
                <PartRow sign="−" label={t('part_expenses')} value={money(view.parts.expensesMinor)} />
                <PartRow sign="−" label={t('part_vendors')} value={money(view.parts.vendorPaymentsMinor)} />
                <PartRow sign="−" label={t('part_deposited')} value={money(view.parts.depositsMinor)} />
              </tbody>
              <tfoot className="border-t bg-muted/40 font-medium">
                <PartRow sign="=" label={t('part_expected')} value={money(view.expectedMinor)} />
              </tfoot>
            </table>
          </div>
        </section>
      )}

      <section aria-labelledby="cash-counts" className="space-y-2">
        <h2 id="cash-counts" className="text-sm font-medium">{t('counts_title')}</h2>
        {view.counts.length === 0
          ? <EmptyState icon={Banknote} title={t('counts_empty')} description={t('counts_empty_hint')} />
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('counts_title')}</caption>
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className={th}>{t('col_date')}</th>
                      <th scope="col" className={cn(th, hideSm, 'text-right')}>{t('col_expected')}</th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_counted')}</th>
                      <th scope="col" className={cn(th, hideSm, 'text-right')}>{t('col_difference')}</th>
                      <th scope="col" className={cn(th, hideSm)}>{t('col_counted_by')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {view.counts.map(c => (
                      <tr key={c.id}>
                        <td className="px-4 py-2 num whitespace-nowrap">
                          {formatAd(c.businessDate, locale)}
                          {c.reason && (
                            <span className="
                              mt-0.5 block font-sans text-xs
                              text-muted-foreground
                            "
                            >
                              {c.reason}
                            </span>
                          )}
                        </td>
                        <td className={cn(`
                          px-4 py-2 text-right num whitespace-nowrap
                        `, hideSm)}
                        >
                          {c.opening ? '—' : money(c.expectedMinor)}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(c.countedMinor)}
                          {/* On a phone the difference column is hidden: it moves under the amount */}
                          <span className={cn(`
                            mt-0.5 block text-xs
                            sm:hidden
                          `, BigInt(c.differenceMinor) < 0n
                            ? `text-destructive`
                            : `text-muted-foreground`)}
                          >
                            <Outcome count={c} money={money} />
                          </span>
                        </td>
                        <td className={cn(`
                          px-4 py-2 text-right num whitespace-nowrap
                        `, hideSm, differenceTone(c.differenceMinor))}
                        >
                          <Outcome count={c} money={money} />
                        </td>
                        <td className={cn('px-4 py-2 text-muted-foreground', hideSm)}>{c.countedBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="cash-transfers" className="space-y-2">
        <h2 id="cash-transfers" className="text-sm font-medium">{t('transfers_title')}</h2>
        {view.transfers.length === 0
          ? <p className="text-sm text-muted-foreground">{t('transfers_empty')}</p>
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('transfers_title')}</caption>
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className={th}>{t('col_date')}</th>
                      <th scope="col" className={th}>{t('col_direction')}</th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_amount')}</th>
                      <th scope="col" className={cn(th, hideSm)}>{t('col_reference')}</th>
                      <th scope="col" className={cn(th, hideSm)}>{t('col_by')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {view.transfers.map(tr => (
                      <tr key={tr.id}>
                        <td className="px-4 py-2 num whitespace-nowrap">{formatAd(tr.businessDate, locale)}</td>
                        <td className="px-4 py-2">
                          {t(`direction_${tr.direction}`)}
                          {tr.note && (
                            <span className="
                              mt-0.5 block text-xs text-muted-foreground
                            "
                            >
                              {tr.note}
                            </span>
                          )}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(tr.amountMinor)}
                        </td>
                        <td className={cn('px-4 py-2 num', hideSm)}>{tr.reference ?? '—'}</td>
                        <td className={cn('px-4 py-2 text-muted-foreground', hideSm)}>{tr.createdBy}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet === 'count' && props.count && (
            <CountForm
              view={view}
              currency={props.currency}
              property={props.property}
              save={props.count}
              submissionKey={submissionKey}
              onDone={() => done(t('counted_notice'))}
            />
          )}
          {sheet === 'transfer' && props.transfer && (
            <TransferForm
              expectedMinor={first ? null : view.expectedMinor}
              currency={props.currency}
              property={props.property}
              save={props.transfer}
              submissionKey={submissionKey}
              onDone={deposit => done(deposit ? t('deposited_notice') : t('withdrawn_notice'))}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function PartRow(props: { sign?: string; label: string; value: string }) {
  return (
    <tr>
      <th scope="row" className="px-4 py-2 text-left font-normal">
        <span aria-hidden className="inline-block w-4 num text-muted-foreground">{props.sign}</span>
        {props.label}
      </th>
      <td className="px-4 py-2 text-right num whitespace-nowrap">{props.value}</td>
    </tr>
  );
}

/** A count's outcome in the history: the opening count, balanced, or the signed difference. */
function Outcome({ count, money }: { count: CashCountView; money: (m: string | bigint) => string }) {
  const t = useTranslations('Cash');
  if (count.opening) {
    return t('opening');
  }
  return BigInt(count.differenceMinor) === 0n
    ? (
        <span className="text-muted-foreground">
          {t('balanced')}
        </span>
      )
    : signed(count.differenceMinor, money);
}

function TodayNote(props: { count: CashCountView; money: (m: string | bigint) => string; time: (iso: string) => string }) {
  const t = useTranslations('Cash');
  const { count: c } = props;
  const difference = BigInt(c.differenceMinor);
  const outcome = c.opening
    ? t('today_opening')
    : difference === 0n ? t('today_balanced') : difference > 0n ? t('today_over', { amount: props.money(difference) }) : t('today_short', { amount: props.money(-difference) });
  return (
    <div role="note" className="rounded-md border bg-card px-4 py-3 text-sm">
      <p className="font-medium">{t('today_title', { amount: props.money(c.countedMinor), time: props.time(c.countedAt), by: c.countedBy })}</p>
      <p className={cn('mt-0.5', difference < 0n
        ? 'text-destructive'
        : `text-muted-foreground`)}
      >
        {outcome}
      </p>
      {c.reason && <p className="mt-0.5 text-muted-foreground">{c.reason}</p>}
    </div>
  );
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode }) {
  const t = useTranslations('Cash');
  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{props.title}</SheetTitle>
        <SheetDescription>{props.description}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">{props.children}</div>
      <SheetFooter className="border-t px-5 py-4">
        {props.message && <p role="alert" className="text-sm text-destructive">{props.message}</p>}
        <Button type="submit" pending={props.pending}>{props.pending ? t('saving') : props.submit}</Button>
      </SheetFooter>
    </form>
  );
}

/** Minor units from what was typed, or null while it isn't a valid amount. */
function minorOrNull(value: string, currency: string): bigint | null {
  if (value.trim() === '') {
    return 0n;
  }
  try {
    return toMinor(value.trim(), currency);
  } catch {
    return null;
  }
}

/**
 * The count, by note with the coins as one amount (the market's notes), or as a total. The counted amount
 * and its difference from the expected update as it is typed; a difference asks for a reason.
 */
function CountForm(props: {
  view: CashView;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Cash');
  const tp = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { view, currency } = props;
  const byNotes = view.notes.length > 0;
  const [mode, setMode] = useState<'notes' | 'total'>(byNotes ? 'notes' : 'total');
  const [quantities, setQuantities] = useState<string[]>(() => view.notes.map(() => ''));
  const [coins, setCoins] = useState('');
  const [total, setTotal] = useState('');
  const [reason, setReason] = useState('');
  const money = (minor: bigint) => formatMoney(minor, currency, locale);
  const unit = 10 ** minorDigits(currency);
  const first = view.last === null;
  const form = useActionForm(
    CountCashInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      detailKeys: ['difference'],
      explain: (field, reason) => {
        if (field === 'accounts') {
          return accountsMessage([reason ?? ''], tp);
        }
        if (reason === 'decimals') {
          return tp('error_decimals', { currency, digits: minorDigits(currency) });
        }
        return field === 'reason' ? t('error_reason') : field === 'businessDate' ? t('error_counted') : undefined;
      },
      summary: fieldErrors => (fieldErrors.businessDate?.[0] === 'counted' ? t('error_counted') : fieldErrors.businessDate ? t('error_day_closed') : fieldErrors.accounts ? accountsMessage(fieldErrors.accounts, tp) : undefined),
    },
  );

  const quantityOf = (i: number) => (/^\d+$/.test(quantities[i] ?? '') ? Number(quantities[i]) : 0);
  const coinsMinor = minorOrNull(coins, currency);
  const totalMinor = minorOrNull(total, currency);
  const countedMinor = mode === 'notes'
    ? (coinsMinor === null ? null : view.notes.reduce((sum, value, i) => sum + BigInt(value) * BigInt(quantityOf(i)), coinsMinor))
    : totalMinor;
  const differenceMinor = countedMinor === null || first ? null : countedMinor - BigInt(view.expectedMinor);
  const submit = () => form.submit(mode === 'notes'
    ? { mode, notes: view.notes.map((valueMinor, i) => ({ valueMinor, quantity: quantityOf(i) })), coins: coins.trim() || '0', reason }
    : { mode, total: total.trim(), reason });

  return (
    <SheetForm
      title={first ? t('count_first') : t('count')}
      description={first ? t('count_first_description') : t('count_description', { amount: money(BigInt(view.expectedMinor)) })}
      submit={t('count_save')}
      pending={form.pending}
      message={form.message}
      onSubmit={submit}
    >
      {byNotes && (
        <fieldset className="flex gap-1 rounded-md border p-1 text-sm">
          <legend className="sr-only">{t('mode_label')}</legend>
          {(['notes', 'total'] as const).map(m => (
            <label
              key={m}
              className="
                flex-1 cursor-pointer rounded-sm px-3 py-1.5 text-center
                has-checked:bg-primary has-checked:text-primary-foreground
                has-focus-visible:ring-2 has-focus-visible:ring-ring
              "
            >
              <input
                type="radio"
                name="count-mode"
                value={m}
                checked={mode === m}
                onChange={() => setMode(m)}
                className="sr-only"
              />
              {t(`mode_${m}`)}
            </label>
          ))}
        </fieldset>
      )}

      {mode === 'notes'
        ? (
            <div className="space-y-2">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('notes_caption')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 font-medium">{t('col_note')}</th>
                    <th scope="col" className="py-1 font-medium">{t('col_quantity')}</th>
                    <th scope="col" className="py-1 text-right font-medium">{t('col_amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.notes.map((value, i) => {
                    const label = formatCount(value / unit, locale);
                    return (
                      <tr key={value}>
                        <th
                          scope="row"
                          className="py-1 pr-3 text-left num font-medium"
                        >
                          {label}
                        </th>
                        <td className="py-1 pr-3">
                          <Input
                            id={`note-${value}`}
                            inputMode="numeric"
                            autoFocus={i === 0}
                            aria-label={t('note_quantity', { note: label })}
                            className="h-9 w-24 num"
                            value={quantities[i]}
                            onChange={e => setQuantities(q => q.map((x, j) => (j === i ? e.target.value.replace(/\D/g, '') : x)))}
                          />
                        </td>
                        <td className="
                          py-1 text-right num text-muted-foreground
                        "
                        >
                          {quantityOf(i) > 0 ? money(BigInt(value) * BigInt(quantityOf(i))) : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <Field id="c-coins" label={t('coins_label', { currency })} error={form.fieldErrors.coins}>
                <Input id="c-coins" inputMode="decimal" className="w-40 num" value={coins} onChange={e => setCoins(e.target.value)} {...describedBy('c-coins', form.fieldErrors.coins)} />
              </Field>
            </div>
          )
        : (
            <Field id="c-total" label={t('total_label', { currency })} error={form.fieldErrors.total} required>
              <Input
                id="c-total"
                inputMode="decimal"
                autoFocus
                className="h-12 num text-2xl"
                value={total}
                aria-required="true"
                onChange={e => setTotal(e.target.value)}
                {...describedBy('c-total', form.fieldErrors.total, true)}
              />
            </Field>
          )}

      <dl className="divide-y rounded-md border text-sm" aria-live="polite">
        <div className="flex justify-between px-3 py-2">
          <dt>{t('counted')}</dt>
          <dd className="num font-medium">{countedMinor === null ? '—' : money(countedMinor)}</dd>
        </div>
        {!first && (
          <>
            <div className="
              flex justify-between px-3 py-2 text-muted-foreground
            "
            >
              <dt>{t('expected')}</dt>
              <dd className="num">{money(BigInt(view.expectedMinor))}</dd>
            </div>
            <div className={cn('flex justify-between px-3 py-2', differenceMinor !== null && differenceMinor < 0n && `
              text-destructive
            `)}
            >
              <dt>{differenceMinor === null || differenceMinor === 0n ? t('difference') : differenceMinor > 0n ? t('over') : t('short')}</dt>
              <dd className="num font-medium">{differenceMinor === null ? '—' : money(differenceMinor < 0n ? -differenceMinor : differenceMinor)}</dd>
            </div>
          </>
        )}
      </dl>

      {(differenceMinor !== null && differenceMinor !== 0n) || form.fieldErrors.reason
        ? (
            <Field id="c-reason" label={t('reason_label')} hint={t('reason_hint')} error={form.fieldErrors.reason} required>
              <textarea id="c-reason" rows={2} className={textareaClass} value={reason} aria-required="true" onChange={e => setReason(e.target.value)} {...describedBy('c-reason', form.fieldErrors.reason, true)} />
            </Field>
          )
        : null}
    </SheetForm>
  );
}

/** Cash to the bank (with the slip number) or from it. */
function TransferForm(props: {
  expectedMinor: string | null;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: (deposit: boolean) => void;
}) {
  const t = useTranslations('Cash');
  const tp = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState({ direction: 'deposit' as 'deposit' | 'withdrawal', amount: '', reference: '', note: '' });
  const deposit = values.direction === 'deposit';
  const form = useActionForm(
    TransferCashInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(deposit),
    {
      detailKeys: ['expected'],
      explain: (field, reason, detail) => {
        if (reason === 'decimals') {
          return tp('error_decimals', { currency: props.currency, digits: minorDigits(props.currency) });
        }
        if (reason === 'over_cash') {
          return t('error_over_cash', { amount: formatMoney(toMinor(detail.expected?.[0] ?? '0', props.currency), props.currency, locale) });
        }
        if (field === 'reference') {
          return t('error_reference');
        }
        return field === 'amount' ? t('error_amount') : undefined;
      },
      summary: fieldErrors => (fieldErrors.businessDate ? t('error_day_closed') : fieldErrors.accounts ? accountsMessage(fieldErrors.accounts, tp) ?? t('error_accounts') : undefined),
    },
  );
  const set = (key: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues(v => ({ ...v, [key]: e.target.value }));

  return (
    <SheetForm
      title={t('transfer')}
      description={props.expectedMinor ? t('transfer_description', { amount: formatMoney(BigInt(props.expectedMinor), props.currency, locale) }) : t('transfer_description_first')}
      submit={deposit ? t('deposit_save') : t('withdraw_save')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit(values)}
    >
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">{t('direction_label')}</legend>
        <div className="flex gap-1 rounded-md border p-1 text-sm">
          {(['deposit', 'withdrawal'] as const).map(d => (
            <label
              key={d}
              className="
                flex-1 cursor-pointer rounded-sm px-3 py-1.5 text-center
                has-checked:bg-primary has-checked:text-primary-foreground
                has-focus-visible:ring-2 has-focus-visible:ring-ring
              "
            >
              <input
                type="radio"
                name="transfer-direction"
                value={d}
                checked={values.direction === d}
                onChange={() => setValues(v => ({ ...v, direction: d }))}
                className="sr-only"
              />
              {t(`direction_${d}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <Field id="t-amount" label={t('amount_label', { currency: props.currency })} error={form.fieldErrors.amount} required>
        <Input
          id="t-amount"
          inputMode="decimal"
          autoFocus
          className="h-12 num text-2xl"
          value={values.amount}
          aria-required="true"
          onChange={set('amount')}
          {...describedBy('t-amount', form.fieldErrors.amount, true)}
        />
      </Field>
      <Field id="t-reference" label={deposit ? t('reference_deposit') : t('reference_withdrawal')} error={form.fieldErrors.reference} required={deposit}>
        <Input id="t-reference" className="num" value={values.reference} aria-required={deposit} onChange={set('reference')} {...describedBy('t-reference', form.fieldErrors.reference, deposit)} />
      </Field>
      <div className="space-y-1.5">
        <Label htmlFor="t-note">{t('note_label')}</Label>
        <textarea id="t-note" rows={2} className={textareaClass} value={values.note} onChange={set('note')} />
      </div>
    </SheetForm>
  );
}
