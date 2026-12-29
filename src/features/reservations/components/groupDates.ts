import { useLocale, useTranslations } from 'next-intl';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';

// Dates on the group pages (Unit 12.1). Words come from the locale files and formatAd(), not Intl, so Nepali
// reads the same on every runtime (Intl has no Nepali calendar data in most browsers).

/** The stay as dates: "10 Dec 2026 – 12 Dec 2026" ([arrival, departure) like reservations). */
export function stayDates(arrival: string, departure: string, locale: 'en' | 'ne') {
  return `${formatAd(arrival, locale)} – ${formatAd(departure, locale)}`;
}

/** A night as a column heading: weekday and day of month ("Thu 10"), with the month on the first night and the 1st. */
export function useNightLabel() {
  const t = useTranslations('Dates');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const weekdays = [t('weekday_sun'), t('weekday_mon'), t('weekday_tue'), t('weekday_wed'), t('weekday_thu'), t('weekday_fri'), t('weekday_sat')];
  return (night: string, withMonth: boolean) => {
    const weekday = weekdays[new Date(`${night}T00:00:00Z`).getUTCDay()];
    const day = String(Number(night.slice(8, 10)));
    // formatAd: "10 Dec 2026" in English, "२०२६ डिसेम्बर १०" in Nepali
    const month = formatAd(night, locale).split(' ')[1];
    const date = locale === 'ne' ? toDevanagariDigits(day) : day;
    return withMonth ? `${weekday} ${date} ${month}` : `${weekday} ${date}`;
  };
}
