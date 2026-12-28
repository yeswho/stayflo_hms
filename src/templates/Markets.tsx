import { Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '@/utils/money';
import { sectionHeading } from './landing';
import { Wrap } from './Wrap';

/**
 * One room night of 5,000 as each market's seeded taxes post it (`ACCOUNTING_TEMPLATES`, Unit 8.1):
 * Nepal 10 % service charge then 13 % VAT on both; India CGST and SGST of 2.5 % each, a night under ₹7,500.
 */
const MARKETS = [
  {
    id: 'np',
    currency: 'NPR',
    lines: [
      { key: 'line_room', minor: 500_000n },
      { key: 'line_sc', minor: 50_000n },
      { key: 'line_vat', minor: 71_500n },
    ],
    facts: ['np_dates', 'np_fiscal', 'np_tax_id', 'np_payments'],
  },
  {
    id: 'in',
    currency: 'INR',
    lines: [
      { key: 'line_room', minor: 500_000n },
      { key: 'line_cgst', minor: 12_500n },
      { key: 'line_sgst', minor: 12_500n },
    ],
    facts: ['in_slabs', 'in_fiscal', 'in_tax_id', 'in_payments'],
  },
] as const;

/** Local where the hotel is: the same room night under Nepal's and India's rules, and what any other country gets. */
export const Markets = () => {
  const t = useTranslations('Markets');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';

  return (
    <section id="markets" className="scroll-mt-14 border-b">
      <Wrap className="
        py-20
        sm:py-28
      "
      >
        <div className="max-w-2xl">
          <h2 className={sectionHeading}>{t('title')}</h2>
          <p className="mt-4 text-lg text-pretty text-muted-foreground">{t('description')}</p>
        </div>

        <div className="
          mt-12 grid gap-12
          lg:grid-cols-2 lg:gap-16
        "
        >
          {MARKETS.map((market) => {
            const total = market.lines.reduce((sum, line) => sum + line.minor, 0n);
            return (
              <article key={market.id}>
                <h3 className="text-xl font-semibold tracking-tight">{t(`${market.id}_name`)}</h3>
                <figure
                  aria-label={t('folio_label', { country: t(`${market.id}_name`) })}
                  className="mt-5 rounded-xl border bg-card"
                >
                  <dl className="px-5 py-2 text-sm">
                    {market.lines.map(line => (
                      <div
                        key={line.key}
                        className="flex justify-between gap-4 py-1.5"
                      >
                        <dt className="text-muted-foreground">{t(line.key)}</dt>
                        <dd className="num">{formatMoney(line.minor, market.currency, locale, { symbol: false })}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="
                    flex justify-between gap-4 border-t px-5 py-3 font-medium
                  "
                  >
                    <span>{t('line_total')}</span>
                    <span className="num">{formatMoney(total, market.currency, locale)}</span>
                  </div>
                </figure>
                <ul className="mt-6 border-t">
                  {market.facts.map(fact => (
                    <li
                      key={fact}
                      className="flex gap-3 border-b py-3.5 text-pretty"
                    >
                      <Check
                        aria-hidden="true"
                        className="mt-1 size-4 shrink-0 text-muted-foreground"
                      />
                      {t(fact)}
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>

        <div className="mt-12 max-w-2xl">
          <h3 className="font-medium">{t('other_title')}</h3>
          <p className="mt-2 text-pretty text-muted-foreground">{t('other_body')}</p>
        </div>
      </Wrap>
    </section>
  );
};
