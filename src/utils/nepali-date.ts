import { BS_FIRST_YEAR, BS_LAST_YEAR, BS_MONTH_DAYS } from './nepali-date-data';

// Bikram Sambat (BS) ↔ AD conversion (ADR-015). Dates are stored in AD; BS is for display only.
// AD dates are `YYYY-MM-DD` strings, the same as Postgres `date` columns, so no time zone is involved.

export type BsDate = { year: number; month: number; day: number };

/** BS 2000-01-01 (Baisakh 1). */
const EPOCH_AD_DAY = Date.UTC(1943, 3, 14) / 86_400_000;

// Day offset of Baisakh 1 of each BS year from the epoch; one extra entry marks the end of the table.
const YEAR_START: number[] = [0];
for (const months of BS_MONTH_DAYS) {
  YEAR_START.push(YEAR_START.at(-1)! + months.reduce((sum, days) => sum + days, 0));
}

const AD_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function adToDayNumber(ad: string): number {
  const match = AD_PATTERN.exec(ad);
  if (!match) {
    throw new RangeError(`Not an AD date (YYYY-MM-DD): ${ad}`);
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError(`Not a valid AD date: ${ad}`);
  }
  return time / 86_400_000;
}

function dayNumberToAd(dayNumber: number): string {
  return new Date(dayNumber * 86_400_000).toISOString().slice(0, 10);
}

/** Days in a BS month. Throws RangeError outside BS 2000–2090. */
export function daysInBsMonth(year: number, month: number): number {
  const days = BS_MONTH_DAYS[year - BS_FIRST_YEAR]?.[month - 1];
  if (!Number.isInteger(year) || !Number.isInteger(month) || days === undefined) {
    throw new RangeError(`BS ${year}-${month} is outside the supported range (${BS_FIRST_YEAR}–${BS_LAST_YEAR})`);
  }
  return days;
}

export function isValidBsDate(bs: BsDate): boolean {
  try {
    return Number.isInteger(bs.day) && bs.day >= 1 && bs.day <= daysInBsMonth(bs.year, bs.month);
  } catch {
    return false;
  }
}

/** Whether an AD date can be shown in BS (inside the table's range). */
export function isAdInBsRange(ad: string): boolean {
  const offset = adToDayNumber(ad) - EPOCH_AD_DAY;
  return offset >= 0 && offset < YEAR_START.at(-1)!;
}

/** AD `YYYY-MM-DD` → BS. Throws RangeError for invalid dates or dates outside BS 2000–2090. */
export function adToBs(ad: string): BsDate {
  const offset = adToDayNumber(ad) - EPOCH_AD_DAY;
  if (offset < 0 || offset >= YEAR_START.at(-1)!) {
    throw new RangeError(`AD ${ad} is outside the supported BS range (${BS_FIRST_YEAR}–${BS_LAST_YEAR})`);
  }

  // Binary search for the year, then walk at most 12 months
  let low = 0;
  let high = BS_MONTH_DAYS.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (YEAR_START[mid]! <= offset) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  let rest = offset - YEAR_START[low]!;
  const months = BS_MONTH_DAYS[low]!;
  let month = 0;
  while (rest >= months[month]!) {
    rest -= months[month]!;
    month++;
  }
  return { year: BS_FIRST_YEAR + low, month: month + 1, day: rest + 1 };
}

/** BS → AD `YYYY-MM-DD`. Throws RangeError for an invalid BS date or one outside BS 2000–2090. */
export function bsToAd(bs: BsDate): string {
  if (!isValidBsDate(bs)) {
    throw new RangeError(`Not a valid BS date: ${bs.year}-${bs.month}-${bs.day}`);
  }
  const index = bs.year - BS_FIRST_YEAR;
  let offset = YEAR_START[index]!;
  for (let m = 0; m < bs.month - 1; m++) {
    offset += BS_MONTH_DAYS[index]![m]!;
  }
  return dayNumberToAd(EPOCH_AD_DAY + offset + bs.day - 1);
}

// Calendar data, not UI copy: the month names a Nepali calendar prints, in each script.
const MONTH_NAMES = {
  en: ['Baisakh', 'Jestha', 'Asar', 'Shrawan', 'Bhadra', 'Asoj', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'],
  ne: ['बैशाख', 'जेठ', 'असार', 'साउन', 'भदौ', 'असोज', 'कात्तिक', 'मंसिर', 'पुस', 'माघ', 'फागुन', 'चैत'],
} as const;

const AD_MONTH_NAMES = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ne: ['जनवरी', 'फेब्रुअरी', 'मार्च', 'अप्रिल', 'मे', 'जुन', 'जुलाई', 'अगस्ट', 'सेप्टेम्बर', 'अक्टोबर', 'नोभेम्बर', 'डिसेम्बर'],
} as const;

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

export function toDevanagariDigits(text: string): string {
  return text.replace(/\d/g, digit => DEVANAGARI_DIGITS[Number(digit)]!);
}

/**
 * Formats a BS date.
 * - `iso`: `2081-04-01` (Latin digits, for data and invoices' machine-readable fields).
 * - `long`: `1 Shrawan 2081` in English, `२०८१ साउन १` in Nepali.
 */
export function formatBs(bs: BsDate, options: { locale?: 'en' | 'ne'; style?: 'iso' | 'long' } = {}): string {
  const { locale = 'en', style = 'long' } = options;
  if (style === 'iso') {
    return `${bs.year}-${String(bs.month).padStart(2, '0')}-${String(bs.day).padStart(2, '0')}`;
  }
  const monthName = MONTH_NAMES[locale][bs.month - 1];
  return locale === 'ne'
    ? toDevanagariDigits(`${bs.year} ${monthName} ${bs.day}`)
    : `${bs.day} ${monthName} ${bs.year}`;
}

/**
 * Formats an AD date: `7 Dec 2026` in English, `२०२६ डिसेम्बर ७` in Nepali. Not Intl, for the same
 * reason as formatMoney(): browsers without Nepali locale data would print English.
 */
export function formatAd(ad: string, locale: 'en' | 'ne' = 'en'): string {
  const date = new Date(adToDayNumber(ad) * 86_400_000);
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
  return locale === 'ne'
    ? toDevanagariDigits(`${year} ${AD_MONTH_NAMES.ne[month]} ${day}`)
    : `${day} ${AD_MONTH_NAMES.en[month]} ${year}`;
}

/**
 * An instant in a time zone: `7 Dec 2026, 14:05` in English, `२०२६ डिसेम्बर ७, १४:०५` in Nepali, or only the
 * time with `show: 'time'`. Intl only splits the instant into parts in `en-US` (data every runtime has); the
 * words and digits come from formatAd(), so the server's HTML and the hydrated page always agree.
 */
export function formatInstant(instant: string | Date, locale: 'en' | 'ne', timeZone: string, show: 'datetime' | 'time' = 'datetime'): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant)).map(part => [part.type, part.value]));
  const time = `${parts.hour}:${parts.minute}`;
  if (show === 'time') {
    return locale === 'ne' ? toDevanagariDigits(time) : time;
  }
  const date = formatAd(`${parts.year}-${parts.month}-${parts.day}`, locale);
  return `${date}, ${locale === 'ne' ? toDevanagariDigits(time) : time}`;
}

/** A plain number with Western grouping (`1,240`, `3.4`), in Devanagari digits in Nepali. Not Intl's ne data (see formatInstant). */
export function formatCount(n: number, locale: 'en' | 'ne', maximumFractionDigits = 0): string {
  const text = new Intl.NumberFormat('en-US', { maximumFractionDigits }).format(n);
  return locale === 'ne' ? toDevanagariDigits(text) : text;
}
