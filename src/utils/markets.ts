import type { FiscalCalendar } from './fiscal-year';
import { COUNTRY_CODES } from './countries';

// Markets (Unit 8.1, ADR-029). A property's country picks its market, and the market gives the defaults
// a new property starts with (currency, time zone, fiscal calendar, taxes) and the local rules StayFlo
// applies to it (tax ID format, phone numbers, BS dates). Nepal and India have packs; every other
// country is `OTHER`, with neutral defaults the property sets itself. Pure: shared by app and worker.

export type Market = 'NP' | 'IN' | 'OTHER';

/** What a property's tax registration number is called and checked as. */
export type TaxIdKind = 'pan' | 'gstin' | 'tax_id';

export type MarketPack = {
  /** The currency a new property starts with; null = the user picks one (`OTHER`). */
  currency: string | null;
  /** The time zone a new property starts with; null = the browser's own (`OTHER`). */
  timezone: string | null;
  fiscalCalendar: FiscalCalendar;
  taxId: TaxIdKind;
  /** Country calling code added to local phone numbers; null = numbers are kept as typed. */
  dialCode: string | null;
};

export const MARKETS: Record<Market, MarketPack> = {
  NP: { currency: 'NPR', timezone: 'Asia/Kathmandu', fiscalCalendar: 'nepal', taxId: 'pan', dialCode: '977' },
  IN: { currency: 'INR', timezone: 'Asia/Kolkata', fiscalCalendar: 'april', taxId: 'gstin', dialCode: '91' },
  OTHER: { currency: null, timezone: null, fiscalCalendar: 'gregorian', taxId: 'tax_id', dialCode: null },
};

/** The country a property is created in, before the user picks one. */
export const DEFAULT_COUNTRY = 'NP';

export function marketOf(country: string | null | undefined): Market {
  return country === 'NP' || country === 'IN' ? country : 'OTHER';
}

export function isCountryCode(value: string): boolean {
  return COUNTRY_CODES.includes(value);
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * An Indian GSTIN: state code, the holder's PAN, entity number, `Z` and a check character (base-36
 * weights 1 and 2, as GSTN publishes it). Case is the caller's: pass it upper-cased.
 */
export function isValidGstin(value: string): boolean {
  if (!GSTIN_SHAPE.test(value)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GSTIN_CHARS.indexOf(value[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36] === value[14];
}

/** A tax ID input's keyboard and longest value, per kind. */
export const TAX_ID_INPUT = {
  pan: { inputMode: 'numeric', maxLength: 9 },
  gstin: { inputMode: 'text', maxLength: 15 },
  tax_id: { inputMode: 'text', maxLength: 20 },
} as const satisfies Record<TaxIdKind, { inputMode: 'numeric' | 'text'; maxLength: number }>;

/** A tax ID as stored: trimmed, spaces gone, upper-cased. */
export function normalizeTaxId(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

/**
 * Why a (normalized) tax ID doesn't fit the market, or null if it does: Nepal's PAN is 9 digits, India's
 * GSTIN 15 characters with a valid check character, anywhere else 3–20 letters, digits and dashes.
 */
export function taxIdError(kind: TaxIdKind, value: string): 'pan' | 'gstin' | 'format' | null {
  switch (kind) {
    case 'pan': return /^\d{9}$/.test(value) ? null : 'pan';
    case 'gstin': return isValidGstin(value) ? null : 'gstin';
    default: return /^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$/.test(value) ? null : 'format';
  }
}
