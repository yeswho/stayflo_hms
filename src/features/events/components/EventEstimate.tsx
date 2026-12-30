'use client';

import type { EventDetail } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, formatMoney, toMinor } from '@/utils/money';

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-1.5 align-top';

/**
 * What the event comes to (Unit 14.3, FR-27.2, FR-27.3): every item at the higher of guaranteed and actual,
 * the discounts, service charge, VAT and the total from the property's tax rules, as saved; and the event's
 * account, where advances are paid and the bill is invoiced, refunded or moved to the city ledger. Once the
 * event is closed these are the charges that were posted.
 */
export function EventEstimate(props: { event: EventDetail; propertySlug: string; currency: string; canOpenAccount: boolean }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { billing, account, status } = props.event;
  const money = (value: string) => formatMoney(toMinor(value, props.currency), props.currency, locale);
  const ended = status === 'cancelled' || status === 'lost';
  const closed = status === 'completed';
  const owed = toMinor(account.balance, props.currency);

  return (
    <section aria-labelledby="event-estimate" className="mb-10 space-y-3">
      <div>
        <h2 id="event-estimate" className="text-base font-semibold">{closed ? t('estimate_posted_title') : t('estimate_title')}</h2>
        <p className="text-sm text-muted-foreground">{closed ? t('estimate_posted_hint') : ended ? t('estimate_ended_hint') : t('estimate_hint')}</p>
      </div>
      <div className="
        grid gap-6
        lg:grid-cols-[minmax(0,1fr)_18rem]
      "
      >
        {!ended && (
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('estimate_title')}</caption>
              <thead className="border-b">
                <tr>
                  <th scope="col" className={cn(th, 'text-left')}>{t('estimate_item')}</th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('estimate_quantity')}</th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('estimate_unit', { currency: props.currency })}</th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('estimate_discount')}</th>
                  <th scope="col" className={cn(th, 'text-right')}>{t('estimate_amount', { currency: props.currency })}</th>
                </tr>
              </thead>
              <tbody>
                {billing.items.length === 0 && (
                  <tr>
                    <td
                      colSpan={5}
                      className={cn(td, `py-4 text-muted-foreground`)}
                    >
                      {t('estimate_empty')}
                    </td>
                  </tr>
                )}
                {billing.items.map(item => (
                  <tr
                    key={item.ref}
                    className="
                      border-b
                      last:border-0
                    "
                  >
                    <th scope="row" className={cn(td, 'text-left font-normal')}>
                      <span className="text-muted-foreground">{`${t(`estimate_kind_${item.kind}`)} · `}</span>
                      {item.description}
                      {item.uncoded && (
                        <span className="block text-xs text-signal-warn">
                          {t('estimate_uncoded')}
                        </span>
                      )}
                    </th>
                    <td className={cn(td, 'text-right num')}>{item.quantity}</td>
                    <td className={cn(td, 'text-right num')}>{money(item.unitPrice)}</td>
                    <td className={cn(td, 'text-right num text-muted-foreground')}>{toMinor(item.discount, props.currency) > 0n ? money(`-${item.discount}`) : '–'}</td>
                    <td className={cn(td, 'text-right num')}>{money(item.net)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t">
                <tr>
                  <th
                    scope="row"
                    colSpan={4}
                    className={cn(td, `
                      text-right font-normal text-muted-foreground
                    `)}
                  >
                    {t('preview_charges')}
                  </th>
                  <td className={cn(td, 'text-right num')}>{money(billing.gross)}</td>
                </tr>
                {toMinor(billing.discount, props.currency) > 0n && (
                  <tr>
                    <th
                      scope="row"
                      colSpan={4}
                      className={cn(td, `
                        text-right font-normal text-muted-foreground
                      `)}
                    >
                      {t('preview_discounts')}
                      {billing.overLimit && <span className="block text-xs">{t('estimate_over_limit', { limit: bpsToPercent(billing.discountLimitBps) })}</span>}
                    </th>
                    <td className={cn(td, 'text-right num')}>{money(`-${billing.discount}`)}</td>
                  </tr>
                )}
                <tr>
                  <th
                    scope="row"
                    colSpan={4}
                    className={cn(td, `
                      text-right font-normal text-muted-foreground
                    `)}
                  >
                    {t('preview_before_tax')}
                  </th>
                  <td className={cn(td, 'text-right num')}>{money(billing.net)}</td>
                </tr>
                {billing.taxes.map(tax => (
                  <tr key={`${tax.name}|${tax.rateBps}`}>
                    <th
                      scope="row"
                      colSpan={4}
                      className={cn(td, `
                        text-right font-normal text-muted-foreground
                      `)}
                    >
                      {tax.rateBps === null ? tax.name : t('estimate_tax', { name: tax.name, rate: bpsToPercent(tax.rateBps) })}
                    </th>
                    <td className={cn(td, 'text-right num')}>{money(tax.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t">
                  <th
                    scope="row"
                    colSpan={4}
                    className={cn(td, `py-2 text-right font-semibold`)}
                  >
                    {t('estimate_total')}
                  </th>
                  <td className={cn(td, 'py-2 text-right num font-semibold')}>{money(billing.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        <aside
          aria-labelledby="event-account"
          className={cn(`h-fit rounded-md border bg-card p-4`, ended && `
            max-w-sm
          `)}
        >
          <h3 id="event-account" className="text-sm font-semibold">{t('account_title')}</h3>
          {account.folioId
            ? (
                <>
                  <dl className="
                    mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm
                  "
                  >
                    <dt className="text-muted-foreground">{t('account_paid')}</dt>
                    <dd className="text-right num">{money(account.paid)}</dd>
                    <dt className="text-muted-foreground">{owed < 0n ? t('account_credit') : t('account_owed')}</dt>
                    <dd className={cn('text-right num font-medium', owed > 0n && `
                      text-overdue
                    `)}
                    >
                      {formatMoney(owed < 0n ? -owed : owed, props.currency, locale)}
                    </dd>
                  </dl>
                  <p className="mt-3 text-xs text-muted-foreground">{closed ? t('account_hint_closed') : t('account_hint')}</p>
                  {props.canOpenAccount && (
                    <Link
                      href={`/dashboard/${props.propertySlug}/house-accounts/${account.folioId}`}
                      className="
                        mt-3 inline-block text-sm font-medium underline
                        underline-offset-4
                      "
                    >
                      {t('account_open')}
                    </Link>
                  )}
                </>
              )
            : <p className="mt-2 text-sm text-muted-foreground">{t('account_none')}</p>}
        </aside>
      </div>
    </section>
  );
}
