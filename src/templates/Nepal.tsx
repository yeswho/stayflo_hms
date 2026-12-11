import { Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '@/utils/money';
import { adToBs, formatAd, formatBs, toDevanagariDigits } from '@/utils/nepali-date';
import { sectionHeading } from './landing';
import { Wrap } from './Wrap';

const POINTS = ['dates', 'money', 'tax', 'payments', 'language'] as const;

/** A room service charge as the folio posts it (PRD FR-20 AC): FOOD 1,000 → 100 service charge, 143 VAT. */
const LINES = [
  { key: 'line_food', minor: 100_000n },
  { key: 'line_service', minor: 10_000n },
  { key: 'line_vat', minor: 14_300n },
] as const;

/**
 * Local by default: today's date set large in Bikram Sambat (the page's one type moment), its AD date and
 * fiscal year under it, and a folio showing how service charge and VAT land.
 */
export const Nepal = (props: { today: string }) => {
  const t = useTranslations('Nepal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const bs = adToBs(props.today);
  // The fiscal year runs Shrawan (month 4) to Ashadh
  const start = bs.month >= 4 ? bs.year : bs.year - 1;
  const fiscalYear = `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
  const total = LINES.reduce((sum, line) => sum + line.minor, 0n);

  return (
    <section id="nepal" className="scroll-mt-14 border-b">
      <Wrap className="
        grid gap-14 py-20
        sm:py-28
        lg:grid-cols-[1fr_1fr] lg:gap-20
      "
      >
        <div>
          <h2 className={sectionHeading}>{t('title')}</h2>
          <ul className="mt-10 border-t">
            {POINTS.map(id => (
              <li key={id} className="flex gap-3 border-b py-4 text-pretty">
                <Check
                  aria-hidden="true"
                  className="mt-1 size-4 shrink-0 text-muted-foreground"
                />
                {t(`point_${id}`)}
              </li>
            ))}
          </ul>
        </div>

        <div className="flex flex-col gap-10">
          <div>
            <p className="text-sm text-muted-foreground">{t('today')}</p>
            <p
              lang="ne"
              className="
                mt-2 text-5xl leading-[1.2] font-semibold
                sm:text-7xl
              "
            >
              {formatBs(bs, { locale: 'ne' })}
            </p>
            <p className="
              mt-4 flex flex-wrap gap-x-4 gap-y-1 num text-sm
              text-muted-foreground
            "
            >
              <span>{`${formatBs(bs)} BS`}</span>
              <span>{`${formatAd(props.today)} AD`}</span>
              <span>{t('fiscal_year', { year: locale === 'ne' ? toDevanagariDigits(fiscalYear) : fiscalYear })}</span>
            </p>
          </div>

          <figure
            aria-label={t('folio_label')}
            className="rounded-xl border bg-card"
          >
            <figcaption className="border-b px-5 py-3 text-sm font-medium">{t('folio_title')}</figcaption>
            <dl className="px-5 py-2 text-sm">
              {LINES.map(line => (
                <div
                  key={line.key}
                  className="flex justify-between gap-4 py-1.5"
                >
                  <dt className="text-muted-foreground">{t(line.key)}</dt>
                  <dd className="num">{formatMoney(line.minor, 'NPR', locale, { symbol: false })}</dd>
                </div>
              ))}
            </dl>
            <div className="
              flex justify-between gap-4 border-t px-5 py-3 font-medium
            "
            >
              <span>{t('line_total')}</span>
              <span className="num">{formatMoney(total, 'NPR', locale)}</span>
            </div>
          </figure>
        </div>
      </Wrap>
    </section>
  );
};
