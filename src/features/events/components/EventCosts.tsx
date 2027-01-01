'use client';

import type { EventCostsView } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';

const th = 'h-9 px-3 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2 align-top';

/**
 * What the event cost and earned (Unit 15.6, FR-28.6): the expenses and purchase bill lines recorded for it,
 * before VAT, and the margin: its charges before tax (the estimate until it closes) less those costs. Shown
 * to those who read payables; costs are recorded from Expenses and Purchase bills, choosing the event.
 */
export function EventCosts(props: { costs: EventCostsView; currency: string }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const c = props.costs;
  const negative = c.margin.startsWith('-');
  const money = (value: string) => formatMoney(toMinor(value, props.currency), props.currency, locale);
  const percent = c.marginBps === null ? null : `${formatCount(c.marginBps / 100, locale === 'ne' ? 'ne' : 'en', 1)}%`;

  return (
    <section aria-labelledby="event-costs" className="mb-10 space-y-3">
      <div>
        <h2 id="event-costs" className="text-base font-semibold">{t('costs_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('costs_description')}</p>
      </div>
      <dl className="
        grid max-w-2xl grid-cols-3 divide-x rounded-md border bg-card
      "
      >
        <div className="px-4 py-3">
          <dt className="text-xs text-muted-foreground">{c.estimated ? t('costs_revenue_estimated') : t('costs_revenue')}</dt>
          <dd className="mt-0.5 num">{money(c.revenue)}</dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs text-muted-foreground">{t('costs_total')}</dt>
          <dd className="mt-0.5 num">{money(c.total)}</dd>
        </div>
        <div className="px-4 py-3">
          <dt className="text-xs text-muted-foreground">{t('costs_margin')}</dt>
          <dd className={cn('mt-0.5 num', negative && 'text-destructive')}>
            {money(c.margin)}
            {percent && <span className="ml-2 text-xs text-muted-foreground">{percent}</span>}
          </dd>
        </div>
      </dl>
      {c.items.length === 0
        ? <p className="text-sm text-muted-foreground">{t('costs_empty')}</p>
        : (
            <div className="max-w-2xl overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{t('costs_title')}</caption>
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th scope="col" className={th}>{t('costs_column_date')}</th>
                    <th scope="col" className={th}>{t('costs_column_what')}</th>
                    <th scope="col" className={cn(th, 'max-sm:hidden')}>{t('costs_column_from')}</th>
                    <th scope="col" className={cn(th, 'text-right')}>{t('costs_column_amount', { currency: props.currency })}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.items.map(item => (
                    <tr
                      key={`${item.source}-${item.id}`}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <td className={cn(td, `
                        num whitespace-nowrap text-muted-foreground
                      `)}
                      >
                        {formatAd(item.date, locale)}
                      </td>
                      <td className={td}>
                        {item.description}
                        <span className="block text-xs text-muted-foreground">{t(item.source === 'bill' ? 'costs_source_bill' : 'costs_source_expense')}</span>
                      </td>
                      <td className={cn(td, `
                        text-muted-foreground
                        max-sm:hidden
                      `)}
                      >
                        {item.payee ?? '–'}
                      </td>
                      <td className={cn(td, 'text-right num whitespace-nowrap')}>{formatMoney(toMinor(item.amount, props.currency), props.currency, locale, { symbol: false })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}
