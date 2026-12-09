import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

/**
 * An AD date with its BS equivalent alongside (PRD FR-18.2, ADR-015): `7 Dec 2026 · 21 Mangsir 2083 BS`.
 * BS is shown for properties on the Nepal calendar, and only inside the conversion table's range.
 * `date` is AD `YYYY-MM-DD`, as stored.
 */
export function DualDate(props: { date: string; calendar: FiscalCalendar }) {
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const t = useTranslations('DualDate');

  const ad = formatAd(props.date, locale);
  const bs = props.calendar === 'nepal' && isAdInBsRange(props.date)
    ? formatBs(adToBs(props.date), { locale })
    : null;

  return (
    <span>
      <time dateTime={props.date}>{ad}</time>
      {bs && <span className="text-muted-foreground">{` · ${t('bs', { date: bs })}`}</span>}
    </span>
  );
}
