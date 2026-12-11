'use client';

import type { TrialBalance as TrialBalanceData } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { DualDate } from '@/components/DualDate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Posted = { entries: Array<{ businessDate: string }> };

const cell = 'px-3 py-2 sm:px-4';
/** Columns only wide screens show. */
const wide = 'hidden sm:table-cell';
const money = `${cell} num text-right whitespace-nowrap`;

/**
 * The trial balance (FR-12.3, Unit 4.7): each account's balance from the journal as of a business date,
 * debits and credits side by side, totals equal. Postings not yet journaled are named above the table,
 * with "Post to journal" for those who may (accounting.manage); night audit does it daily from Unit 4.10.
 */
export function TrialBalance(props: {
  data: TrialBalanceData;
  businessDate: string;
  currency: string;
  calendar: FiscalCalendar;
  property: { propertySlug: string; propertyId: string };
  post: PropertyAction | null;
}) {
  const t = useTranslations('TrialBalance');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<string | null>(null);
  const { data } = props;
  const amount = (minor: string) => (minor === '0' ? '' : formatMoney(BigInt(minor), props.currency, locale, { symbol: false }));
  const balanced = data.totalDebitMinor === data.totalCreditMinor;

  const post = () => start(async () => {
    const result = await props.post!({ ...props.property, input: {}, idempotencyKey: crypto.randomUUID() });
    if (!result.ok) {
      setSaid(result.error.fieldErrors?.accounts?.[0] === 'unmapped' ? t('post_unmapped') : t('post_failed'));
      return;
    }
    setSaid(t('posted', { days: (result.data as Posted).entries.length }));
    router.refresh();
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="tb-as-of">{t('as_of')}</Label>
            <Input id="tb-as-of" name="asOf" type="date" className="w-40 num" defaultValue={data.asOf} max={props.businessDate} required />
          </div>
          <Button type="submit" variant="outline">{t('show')}</Button>
        </form>
        <p className="text-sm text-muted-foreground">
          {data.journaledThrough
            ? t.rich('journaled_through', { date: () => <DualDate date={data.journaledThrough!} calendar={props.calendar} /> })
            : t('journal_empty')}
        </p>
      </div>

      {data.waiting.postings > 0 && (
        <div
          role="note"
          className="
            flex flex-wrap items-center justify-between gap-3 rounded-lg border
            bg-card px-4 py-3 text-sm
          "
        >
          <p>{t.rich('waiting', { count: data.waiting.postings, date: () => <DualDate date={data.waiting.from!} calendar={props.calendar} /> })}</p>
          {props.post && <Button type="button" size="sm" pending={pending} onClick={post}>{pending ? t('posting') : t('post')}</Button>}
        </div>
      )}
      <p role="status" className={said ? 'text-sm' : 'sr-only'}>{said}</p>

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('caption', { date: data.asOf })}</caption>
          <thead className="
            border-b bg-muted/40 text-left text-xs text-muted-foreground
          "
          >
            <tr>
              <th
                scope="col"
                className={`
                  ${cell}
                  ${wide}
                  font-medium
                `}
              >
                {t('code')}
              </th>
              <th
                scope="col"
                className={`
                  ${cell}
                  font-medium
                `}
              >
                {t('account')}
              </th>
              <th
                scope="col"
                className={`
                  ${cell}
                  ${wide}
                  font-medium
                `}
              >
                {t('type')}
              </th>
              <th
                scope="col"
                className={`
                  ${cell}
                  text-right font-medium whitespace-nowrap
                `}
              >
                {t('debit', { currency: props.currency })}
              </th>
              <th
                scope="col"
                className={`
                  ${cell}
                  text-right font-medium whitespace-nowrap
                `}
              >
                {t('credit', { currency: props.currency })}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {data.rows.length === 0 && (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-6 text-center text-muted-foreground"
                >
                  {t('empty')}
                </td>
              </tr>
            )}
            {data.rows.map(row => (
              <tr key={row.accountId}>
                <td className={`
                  ${cell}
                  ${wide}
                  num
                `}
                >
                  {row.code}
                </td>
                <td className={cell}>
                  {/* On a phone the code leads the name instead of taking a column */}
                  <span className="
                    mr-2 num text-muted-foreground
                    sm:hidden
                  "
                  >
                    {row.code}
                  </span>
                  {row.name}
                </td>
                <td className={`
                  ${cell}
                  ${wide}
                  text-muted-foreground
                `}
                >
                  {t(`type_${row.type}`)}
                </td>
                <td className={money}>{amount(row.debitMinor)}</td>
                <td className={money}>{amount(row.creditMinor)}</td>
              </tr>
            ))}
          </tbody>
          {data.rows.length > 0 && (
            <tfoot className="border-t font-semibold">
              <tr>
                <th
                  scope="row"
                  className={`
                    ${cell}
                    text-left
                    sm:hidden
                  `}
                >
                  {t('total')}
                </th>
                <th
                  scope="row"
                  colSpan={3}
                  className={`
                    ${cell}
                    ${wide}
                    text-left
                  `}
                >
                  {t('total')}
                </th>
                <td className={money}>{formatMoney(BigInt(data.totalDebitMinor), props.currency, locale, { symbol: false })}</td>
                <td className={money}>{formatMoney(BigInt(data.totalCreditMinor), props.currency, locale, { symbol: false })}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {!balanced && <p role="alert" className="text-sm text-destructive">{t('unbalanced')}</p>}
    </div>
  );
}
