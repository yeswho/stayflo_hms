import { useLocale, useTranslations } from 'next-intl';
import { addDays, daysBetween } from '@/utils/BusinessDate';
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

/**
 * The cut-off date a new group starts with: two weeks before arrival (the usual deadline for the rooming list),
 * or halfway from today to the arrival when that is later, so a group booked at short notice still gets time to
 * send its names. Never before today, always before the arrival.
 */
export function defaultCutOff(businessDate: string, arrival: string) {
  const lead = daysBetween(businessDate, arrival);
  if (lead <= 1) {
    return businessDate;
  }
  const halfway = addDays(businessDate, Math.floor((lead - 1) / 2));
  const twoWeeks = addDays(arrival, -14);
  return twoWeeks > halfway ? twoWeeks : halfway;
}
