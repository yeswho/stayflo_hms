// Plain helpers for the rate grid components (kept out of component files for fast refresh).

import { addDays, daysBetween } from '@/utils/BusinessDate';
import { formatMoney, toDecimalString, toMinor } from '@/utils/money';

/** Nights `from` … `to` whose weekday (0 = Sunday) is in the mask; 0 for an incomplete or reversed range. */
export function countNights(from: string, to: string, weekdays: readonly number[]) {
  let span: number;
  try {
    span = daysBetween(from, to) + 1;
  } catch {
    return 0;
  }
  let count = 0;
  for (let i = 0; i < span && i < 800; i++) {
    if (weekdays.includes(new Date(`${addDays(from, i)}T00:00:00Z`).getUTCDay())) {
      count++;
    }
  }
  return count;
}

/** A price as a grid cell shows it: grouped, without the currency, without a zero fraction ("5,000", "4,250.50"). */
export function gridAmount(decimal: string, currency: string, locale: 'en' | 'ne') {
  return plainAmount(toMinor(decimal, currency), currency, locale);
}

/** Minor units shown like a grid cell: grouped, without the currency, without a zero fraction. */
export function plainAmount(minor: bigint, currency: string, locale: 'en' | 'ne') {
  const text = formatMoney(minor, currency, locale);
  return text.slice(text.indexOf(' ') + 1).replace(/\.[0०]+$/, '');
}

/** A typed price in canonical form (`"5000"` → `"5000.00"`), or null if it isn't one. */
export function canonicalPrice(typed: string, currency: string): string | null {
  const value = typed.trim().replaceAll(',', '');
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(value) || /^0+(?:\.0+)?$/.test(value)) {
    return null;
  }
  try {
    return toDecimalString(toMinor(value, currency), currency);
  } catch {
    return null;
  }
}
