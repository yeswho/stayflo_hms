import type { VendorStatement as Statement } from '../queries';
import type { TaxIdKind } from '@/utils/markets';
import { useLocale, useTranslations } from 'next-intl';
import { PrintButton } from '@/components/PrintButton';
import { daysBetween } from '@/utils/BusinessDate';
import { formatMoney } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';

const th = 'py-1.5 pr-3 font-medium';

/**
 * What the hotel owes one vendor as of the business date (Unit 15.1): open bills oldest first, then by age.
 * A sheet to agree balances with the vendor. Ink on white in both themes (`.paper`).
 */
export function VendorStatement(props: { statement: Statement; currency: string; taxIdKind: TaxIdKind }) {
  const t = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const s = props.statement;
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale, { symbol: false });
  const date = (iso: string) => formatAd(iso, locale);

  return (
    <article className="
      mx-auto max-w-3xl space-y-6 rounded-md border paper bg-card p-8
      print:max-w-none print:rounded-none print:border-0 print:p-0
    "
    >
      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">{s.hotel.name}</h1>
          {s.hotel.address && <p className="text-sm text-muted-foreground">{s.hotel.address}</p>}
          {s.hotel.taxId && <p className="num text-xs text-muted-foreground">{`${t('tax_id', { kind: props.taxIdKind })} ${s.hotel.taxId}`}</p>}
        </div>
        <div className="text-right">
          <p className="text-sm font-medium">{t('statement_title')}</p>
          <p className="num text-sm">{t('statement_as_of', { date: date(s.asOf) })}</p>
          <PrintButton label={t('print')} />
        </div>
      </header>

      <section aria-labelledby="st-vendor">
        <h2 id="st-vendor" className="sr-only">{t('vendor')}</h2>
        <p className="font-medium">{s.vendor.name}</p>
        {s.vendor.address && <p className="text-sm text-muted-foreground">{s.vendor.address}</p>}
        {s.vendor.taxId && <p className="num text-xs text-muted-foreground">{`${t('tax_id', { kind: props.taxIdKind })} ${s.vendor.taxId}`}</p>}
      </section>

      <section aria-labelledby="st-bills" className="space-y-2">
        <h2 id="st-bills" className="text-sm font-medium">{t('statement_open_bills')}</h2>
        {s.bills.length === 0
          ? <p className="text-sm text-muted-foreground">{t('statement_nothing_owed')}</p>
          : (
              <table className="w-full text-sm">
                <thead className="
                  border-b text-left text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className={th}>{t('bill_date')}</th>
                    <th scope="col" className={th}>{t('col_bill')}</th>
                    <th scope="col" className={th}>{t('col_due')}</th>
                    <th
                      scope="col"
                      className={`
                        ${th}
                        text-right
                      `}
                    >
                      {t('col_days')}
                    </th>
                    <th
                      scope="col"
                      className={`
                        ${th}
                        text-right
                      `}
                    >
                      {t('col_total')}
                    </th>
                    <th
                      scope="col"
                      className={`
                        ${th}
                        pr-0 text-right
                      `}
                    >
                      {t('col_open')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {s.bills.map(b => (
                    <tr key={b.billNumber}>
                      <td className="py-1.5 pr-3 num whitespace-nowrap">{date(b.billDate)}</td>
                      <td className="py-1.5 pr-3 num">{b.billNumber}</td>
                      <td className="py-1.5 pr-3 num whitespace-nowrap">
                        {date(b.dueDate)}
                        {b.overdue && <span className="ml-2 text-xs font-medium">{t('state_overdue')}</span>}
                      </td>
                      <td className="py-1.5 pr-3 text-right num">{formatCount(daysBetween(b.billDate, s.asOf), locale)}</td>
                      <td className="py-1.5 pr-3 text-right num">{money(b.totalMinor)}</td>
                      <td className="py-1.5 text-right num">{money(b.openMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
      </section>

      <section aria-labelledby="st-aging">
        <h2 id="st-aging" className="mb-2 text-sm font-medium">{t('statement_by_age', { currency: props.currency })}</h2>
        <dl className="
          grid grid-cols-5 gap-px overflow-hidden rounded-md border bg-border
          text-sm
        "
        >
          {([['days_0_30', 'days_0_30'], ['days_31_60', 'days_31_60'], ['days_61_90', 'days_61_90'], ['days_90_plus', 'days_90_plus'], ['total', 'statement_total']] as const).map(([bucket, label]) => (
            <div key={bucket} className="bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">{t(label)}</dt>
              <dd className={bucket === 'total' ? 'num font-semibold' : 'num'}>{money(s.aging[bucket])}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}
