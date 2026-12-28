import type { ImportEntity } from './model';
import * as z from 'zod';
import { ID_DOC_TYPES, normalizePhone } from '@/features/guests';
import { COUNTRY_CODES } from '@/utils/countries';
import { toMinor } from '@/utils/money';
import { bsToAd } from '@/utils/nepali-date';

// What an import can fill, and how a cell becomes a value (FR-15.2, Unit 6.2). Pure and client-safe: the column
// mapper previews with it in the browser, and the validate job (Unit 6.3) maps every staged row with the same
// code. A cell that can't be read gives an error code the page translates, never a guess: a price with too
// many decimals is an error, not a rounded price.

export const DATE_FORMATS = ['ymd', 'dmy', 'mdy', 'bs'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

type Kind
  = | { type: 'text'; max: number }
  /** Uppercased, letters, digits and hyphens: room numbers, room type and charge codes. */
    | { type: 'code'; max: number }
  /** A full name, split into first and last (see splitName). */
    | { type: 'name' }
    | { type: 'email' }
  /** Normalized like the guest form: +977 for Nepali numbers. */
    | { type: 'phone' }
  /** AD or BS, in the order the mapping's `format` says; becomes AD `YYYY-MM-DD`. */
    | { type: 'date' }
    | { type: 'int'; min: number; max: number }
  /** A decimal in the property's currency; becomes minor units (a string, as JSON has no bigint). */
    | { type: 'money' }
    | { type: 'bool' }
  /** An ISO country code, an English country name or a nationality ("Nepali"); becomes the code. */
    | { type: 'country' }
  /** Several values in one cell, split on commas, semicolons or pipes. */
    | { type: 'list'; max: number; itemMax: number }
    | { type: 'choice'; values: readonly string[]; aliases: Record<string, string> };

export type ImportField = Kind & {
  key: string;
  required?: true;
  /** Personal data only `guest.pii.read` may import (checked when rows are validated, Unit 6.3). */
  pii?: true;
  /** Headings that mean this field, besides the key itself; matched loosely (see suggest.ts). */
  synonyms: readonly string[];
};

const text = (key: string, max: number, synonyms: readonly string[]): ImportField => ({ key, type: 'text', max, synonyms });

const ROOM_TYPE_CODE: ImportField = { key: 'room_type_code', type: 'code', max: 10, required: true, synonyms: ['type', 'room type', 'type code', 'room category', 'category', 'कोठाको प्रकार'] };

/** The fields of each entity, in the order the mapper lists them: required first, then the rest. */
export const IMPORT_FIELDS: Record<ImportEntity, readonly ImportField[]> = {
  rooms: [
    { key: 'room_number', type: 'code', max: 10, required: true, synonyms: ['room', 'room no', 'room number', 'room num', 'number', 'कोठा', 'कोठा नं', 'कोठा नम्बर'] },
    ROOM_TYPE_CODE,
    text('room_type_name', 80, ['type name', 'room type name', 'category name']),
    text('floor', 10, ['floor', 'level', 'storey', 'तला']),
    { key: 'features', type: 'list', max: 20, itemMax: 40, synonyms: ['features', 'amenities', 'facilities', 'view', 'tags', 'सुविधा'] },
    { key: 'base_occupancy', type: 'int', min: 1, max: 20, synonyms: ['base occupancy', 'standard occupancy', 'occupancy', 'base pax'] },
    { key: 'max_occupancy', type: 'int', min: 1, max: 20, synonyms: ['max occupancy', 'maximum occupancy', 'max pax', 'capacity', 'max guests'] },
    { key: 'max_adults', type: 'int', min: 1, max: 20, synonyms: ['max adults', 'adults'] },
    { key: 'max_children', type: 'int', min: 0, max: 19, synonyms: ['max children', 'children', 'kids'] },
  ],
  guests: [
    { key: 'full_name', type: 'name', synonyms: ['name', 'full name', 'guest name', 'guest', 'customer', 'customer name', 'नाम', 'पूरा नाम'] },
    text('first_name', 100, ['first name', 'given name', 'forename', 'fname', 'पहिलो नाम']),
    text('last_name', 100, ['last name', 'surname', 'family name', 'lname', 'थर']),
    { key: 'email', type: 'email', synonyms: ['email', 'e mail', 'email address', 'mail', 'इमेल'] },
    { key: 'phone', type: 'phone', synonyms: ['phone', 'mobile', 'phone number', 'mobile number', 'contact', 'contact number', 'cell', 'tel', 'telephone', 'फोन', 'मोबाइल'] },
    { key: 'nationality', type: 'country', synonyms: ['nationality', 'country', 'राष्ट्रियता'] },
    { key: 'dob', type: 'date', synonyms: ['dob', 'date of birth', 'birth date', 'birthday', 'जन्म मिति'] },
    {
      key: 'id_doc_type',
      type: 'choice',
      values: ID_DOC_TYPES,
      aliases: { nagarikta: 'citizenship', citizenship_certificate: 'citizenship', pp: 'passport', driving_license: 'driving_licence', license: 'driving_licence', licence: 'driving_licence', dl: 'driving_licence', nid: 'national_id', national_id_card: 'national_id', voter: 'voter_id', voter_card: 'voter_id', voter_id_card: 'voter_id' },
      synonyms: ['id type', 'document type', 'doc type', 'id document'],
    },
    { ...text('id_doc_number', 50, ['id number', 'id no', 'document number', 'document no', 'citizenship number', 'citizenship no', 'नागरिकता नं']), pii: true },
    { ...text('passport_no', 50, ['passport', 'passport number', 'passport no']), pii: true },
    text('address_line', 200, ['address', 'street', 'address line', 'ठेगाना']),
    text('city', 100, ['city', 'town', 'district', 'शहर', 'जिल्ला']),
    text('address_country', 100, ['address country', 'country of residence', 'resident country']),
    text('company', 200, ['company', 'organisation', 'organization', 'employer', 'agency', 'firm']),
    text('notes', 2000, ['notes', 'note', 'remarks', 'comments', 'कैफियत']),
    { key: 'vip', type: 'bool', synonyms: ['vip', 'is vip'] },
    { key: 'marketing_consent', type: 'bool', synonyms: ['marketing', 'marketing consent', 'newsletter', 'opt in', 'subscribed'] },
  ],
  reservations: [
    { key: 'arrival', type: 'date', required: true, synonyms: ['arrival', 'arrival date', 'check in', 'checkin', 'check in date', 'from', 'आगमन'] },
    { key: 'departure', type: 'date', synonyms: ['departure', 'departure date', 'check out', 'checkout', 'check out date', 'to', 'प्रस्थान'] },
    { key: 'nights', type: 'int', min: 1, max: 30, synonyms: ['nights', 'no of nights', 'number of nights', 'los', 'length of stay'] },
    ROOM_TYPE_CODE,
    { key: 'guest_name', type: 'name', synonyms: ['guest', 'guest name', 'name', 'full name', 'customer', 'booker'] },
    text('guest_first_name', 100, ['first name', 'guest first name', 'given name']),
    text('guest_last_name', 100, ['last name', 'guest last name', 'surname']),
    { key: 'guest_email', type: 'email', synonyms: ['email', 'guest email', 'e mail'] },
    { key: 'guest_phone', type: 'phone', synonyms: ['phone', 'mobile', 'guest phone', 'contact', 'contact number'] },
    { key: 'guest_nationality', type: 'country', synonyms: ['nationality', 'country'] },
    { key: 'rate_plan_code', type: 'code', max: 20, synonyms: ['rate plan', 'rate code', 'plan', 'rate plan code', 'meal plan'] },
    { key: 'nightly_rate', type: 'money', synonyms: ['nightly rate', 'room rate', 'rate per night', 'price', 'tariff'] },
    { key: 'room_number', type: 'code', max: 10, synonyms: ['room', 'room no', 'room number', 'assigned room'] },
    { key: 'adults', type: 'int', min: 1, max: 20, synonyms: ['adults', 'adult', 'pax', 'no of adults'] },
    { key: 'children', type: 'int', min: 0, max: 20, synonyms: ['children', 'child', 'kids', 'no of children'] },
    text('external_ref', 50, ['booking no', 'booking number', 'booking id', 'reservation no', 'reservation number', 'confirmation', 'confirmation number', 'reference', 'ref', 'voucher']),
    text('special_requests', 1000, ['special requests', 'requests', 'remarks', 'notes', 'comments']),
  ],
  menu_items: [
    { ...text('category', 60, ['category', 'section', 'menu category', 'group', 'course', 'वर्ग']), required: true },
    { ...text('name', 80, ['name', 'item', 'item name', 'dish', 'menu item', 'product', 'परिकार']), required: true },
    { key: 'charge_code', type: 'code', max: 20, required: true, synonyms: ['charge code', 'revenue code', 'charge', 'account', 'account code'] },
    { key: 'price', type: 'money', required: true, synonyms: ['price', 'rate', 'amount', 'cost', 'selling price', 'mrp', 'मूल्य', 'दर'] },
    text('name_ne', 80, ['nepali name', 'name nepali', 'name ne', 'नेपाली नाम']),
    text('description', 300, ['description', 'details', 'desc']),
    text('description_ne', 300, ['nepali description', 'description nepali', 'description ne', 'विवरण']),
    { key: 'avg_prep_minutes', type: 'int', min: 0, max: 240, synonyms: ['prep', 'prep time', 'preparation time', 'prep minutes', 'minutes', 'cooking time'] },
    { key: 'is_veg', type: 'bool', synonyms: ['veg', 'vegetarian', 'is veg', 'veg non veg', 'veg nonveg'] },
    { key: 'code', type: 'code', max: 12, synonyms: ['code', 'item code', 'sku', 'plu', 'short code'] },
  ],
};

/** Groups of which at least one field must be mapped and filled: a name either whole or split, an end date or a length. */
export const ONE_OF: Record<ImportEntity, readonly (readonly string[])[]> = {
  rooms: [],
  guests: [['full_name', 'first_name']],
  reservations: [['departure', 'nights'], ['guest_name', 'guest_first_name']],
  menu_items: [],
};

/** Full-name fields and the first and last name fields they fill when those aren't mapped themselves. */
const NAME_SPLITS: Record<string, readonly [first: string, last: string]> = {
  full_name: ['first_name', 'last_name'],
  guest_name: ['guest_first_name', 'guest_last_name'],
};

type FieldMapping = { column: string; format?: DateFormat };
export type ImportMapping = Record<string, FieldMapping>;

/** How a mapping arrives from the browser or a template; checkMapping() checks it against the entity. */
export const MappingSchema = z.record(
  z.string().regex(/^[a-z_]{1,40}$/),
  z.object({ column: z.string().min(1).max(300), format: z.enum(DATE_FORMATS).optional() }),
);

/** Why a cell can't be read; the mapper and the error file (Unit 6.3) translate it. */
type CellError = 'required' | 'too_long' | 'bad_code' | 'bad_email' | 'bad_phone' | 'bad_date' | 'bad_number' | 'out_of_range' | 'bad_price' | 'price_decimals' | 'bad_yes_no' | 'bad_country' | 'bad_choice' | 'too_many';

/** Why a row can't be imported once checked against the file and the hotel's data (Unit 6.3). */
export type CheckError
  = | 'duplicate_in_file' | 'room_exists' | 'unknown_room_type' | 'room_type_conflict' | 'occupancy'
    | 'past_arrival' | 'departure_before_arrival' | 'stay_too_long' | 'beyond_horizon' | 'unknown_rate_plan' | 'no_rate_plan'
    | 'unknown_room' | 'room_type_mismatch' | 'room_overlap' | 'room_taken' | 'no_availability'
    | 'unknown_charge_code' | 'not_fnb' | 'code_exists'
    // Refused when the row was committed (Unit 6.4)
    | 'rate_restricted' | 'no_price' | 'plan_limit' | 'commit_conflict' | 'commit_invalid' | 'commit_forbidden' | 'commit_failed';
/** What a checked row should tell the user without stopping it: the guest it will be linked to. */
export type CheckWarning = 'existing_guest' | 'duplicate_guest_in_file';
export type RowProblem = CellError | CheckError | CheckWarning;

export type SplitName = { first: string; last: string };
type Converted = { ok: true; value: unknown } | { ok: false; error: CellError };

const DEVANAGARI = '०१२३४५६७८९';
const asciiDigits = (value: string) => value.replace(/\p{Nd}/gu, digit => (DEVANAGARI.includes(digit) ? String(DEVANAGARI.indexOf(digit)) : digit));

/**
 * "Ram Bahadur Thapa" → first "Ram Bahadur", last "Thapa"; "Thapa, Ram" → first "Ram", last "Thapa".
 * One word is a first name only.
 */
export function splitName(full: string): SplitName {
  const comma = full.indexOf(',');
  if (comma > 0) {
    return { first: full.slice(comma + 1).trim(), last: full.slice(0, comma).trim() };
  }
  const words = full.trim().split(/\s+/);
  return words.length === 1 ? { first: words[0]!, last: '' } : { first: words.slice(0, -1).join(' '), last: words.at(-1)! };
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, '0');

/** The date parts of a cell, year first or last, without any time Excel or the old system added. */
function dateParts(raw: string) {
  const match = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})(?:[T ]\d{1,2}:\d{2}.*)?$/.exec(asciiDigits(raw.trim()));
  if (!match) {
    return null;
  }
  const [a, b, c] = [match[1]!, match[2]!, match[3]!];
  if (a.length === 4) {
    return { yearFirst: true, year: Number(a), x: Number(b), y: Number(c) };
  }
  return c.length === 4 ? { yearFirst: false, year: Number(c), x: Number(a), y: Number(b) } : null;
}

/**
 * A date cell → AD `YYYY-MM-DD`, or null. A year-first date is always year-month-day; a year-last one is
 * day-month (`dmy`, and BS) or month-day (`mdy`). With `bs`, the date is Bikram Sambat and is converted.
 */
export function parseDate(raw: string, format: DateFormat): string | null {
  const parts = dateParts(raw);
  if (!parts || (format === 'ymd' && !parts.yearFirst)) {
    return null;
  }
  const [month, day] = parts.yearFirst || format === 'mdy' ? [parts.x, parts.y] : [parts.y, parts.x];
  if (format === 'bs') {
    try {
      return bsToAd({ year: parts.year, month, day });
    } catch {
      return null;
    }
  }
  if (parts.year < 1900 || parts.year > 2100 || month < 1 || month > 12 || day < 1 || day > daysInMonth(parts.year, month)) {
    return null;
  }
  return `${parts.year}-${pad(month)}-${pad(day)}`;
}

/**
 * The likely format of a column's dates, from its values: years from 2060 are BS (AD imports reach a few
 * years ahead at most); a first part over 12 is a day, a second one over 12 makes it month-day. Day-month is
 * the default, as written in Nepal.
 */
export function suggestDateFormat(samples: readonly string[]): DateFormat {
  const parts = samples.map(dateParts).filter(part => part !== null);
  if (parts.some(part => part.year >= 2060)) {
    return 'bs';
  }
  if (parts.length > 0 && parts.every(part => part.yearFirst)) {
    return 'ymd';
  }
  const yearLast = parts.filter(part => !part.yearFirst);
  if (!yearLast.some(part => part.x > 12) && yearLast.some(part => part.y > 12)) {
    return 'mdy';
  }
  return 'dmy';
}

/** `Rs. 1,250.50` → minor units of the currency, as a string. Too many decimals is its own error. */
export function parsePrice(raw: string, currency: string): Converted {
  const amount = asciiDigits(raw)
    .trim()
    .replace(/^(?:rs\.?|npr|inr|usd|रु\.?|रू\.?|₹|\$)\s*/i, '')
    .replace(/\s*(?:rs\.?|npr|\/-)$/i, '')
    .replace(/[,\s]/g, '');
  if (!/^\d{1,9}(?:\.\d+)?$/.test(amount)) {
    return { ok: false, error: 'bad_price' };
  }
  let minor: bigint;
  try {
    minor = toMinor(amount, currency);
  } catch {
    return { ok: false, error: 'price_decimals' };
  }
  return minor > 0n ? { ok: true, value: String(minor) } : { ok: false, error: 'out_of_range' };
}

const YES = new Set(['yes', 'y', 'true', 't', '1', 'veg', 'vegetarian', 'v', 'हो', 'छ']);
const NO = new Set(['no', 'n', 'false', 'f', '0', 'non veg', 'nonveg', 'non vegetarian', 'nv', 'होइन', 'छैन']);

export function parseYesNo(raw: string): boolean | null {
  const value = raw.trim().toLowerCase().replace(/[-_\s]+/g, ' ');
  return YES.has(value) ? true : NO.has(value) ? false : null;
}

/** Nationalities and short names people write, beyond the English country names Intl knows. */
const COUNTRY_ALIASES: Record<string, string> = {
  'nepali': 'NP',
  'nepalese': 'NP',
  'नेपाल': 'NP',
  'नेपाली': 'NP',
  'indian': 'IN',
  'chinese': 'CN',
  'american': 'US',
  'usa': 'US',
  'united states of america': 'US',
  'british': 'GB',
  'uk': 'GB',
  'england': 'GB',
  'bangladeshi': 'BD',
  'sri lankan': 'LK',
  'bhutanese': 'BT',
  'japanese': 'JP',
  'korean': 'KR',
  'south korea': 'KR',
  'german': 'DE',
  'french': 'FR',
  'australian': 'AU',
  'canadian': 'CA',
  'russian': 'RU',
  'israeli': 'IL',
  'thai': 'TH',
  'dutch': 'NL',
  'spanish': 'ES',
  'italian': 'IT',
};

let countryIndex: Map<string, string> | null = null;

const countryKey = (value: string) => value.normalize('NFKD').replace(/\p{Script=Inherited}/gu, '').toLowerCase().replace(/[.']/g, '').replace(/\s+/g, ' ').trim();

export function parseCountry(raw: string): string | null {
  if (!countryIndex) {
    countryIndex = new Map(Object.entries(COUNTRY_ALIASES));
    const names = new Intl.DisplayNames(['en'], { type: 'region' });
    for (const code of COUNTRY_CODES) {
      countryIndex.set(code.toLowerCase(), code);
      const name = names.of(code);
      if (name && name !== code) {
        countryIndex.set(countryKey(name), code);
      }
    }
  }
  return countryIndex.get(countryKey(raw)) ?? null;
}

const emailCheck = z.email();

/** One cell → the field's value (null when blank), or why it can't be read. */
export function convertCell(field: ImportField, raw: string, options: { format?: DateFormat } & ImportPlace): Converted {
  const value = raw.trim();
  if (value === '') {
    return { ok: true, value: null };
  }
  switch (field.type) {
    case 'text':
      return value.length > field.max ? { ok: false, error: 'too_long' } : { ok: true, value };
    case 'code': {
      const code = value.toUpperCase();
      return new RegExp(`^[A-Z0-9][A-Z0-9-]{0,${field.max - 1}}$`).test(code) ? { ok: true, value: code } : { ok: false, error: 'bad_code' };
    }
    case 'name':
      return value.length > 200 ? { ok: false, error: 'too_long' } : { ok: true, value: splitName(value) };
    case 'email': {
      const email = value.toLowerCase();
      return email.length <= 254 && emailCheck.safeParse(email).success ? { ok: true, value: email } : { ok: false, error: 'bad_email' };
    }
    case 'phone': {
      const phone = normalizePhone(asciiDigits(value), options.country);
      return phone ? { ok: true, value: phone } : { ok: false, error: 'bad_phone' };
    }
    case 'date': {
      const date = parseDate(value, options.format ?? 'ymd');
      return date ? { ok: true, value: date } : { ok: false, error: 'bad_date' };
    }
    case 'int': {
      const number = asciiDigits(value);
      if (!/^\d{1,6}(?:\.0+)?$/.test(number)) {
        return { ok: false, error: 'bad_number' };
      }
      const n = Number.parseInt(number, 10);
      return n < field.min || n > field.max ? { ok: false, error: 'out_of_range' } : { ok: true, value: n };
    }
    case 'money':
      return options.currency ? parsePrice(value, options.currency) : { ok: false, error: 'bad_price' };
    case 'bool': {
      const yes = parseYesNo(value);
      return yes === null ? { ok: false, error: 'bad_yes_no' } : { ok: true, value: yes };
    }
    case 'country': {
      const code = parseCountry(value);
      return code ? { ok: true, value: code } : { ok: false, error: 'bad_country' };
    }
    case 'list': {
      const items = [...new Set(value.split(/[,;|]/).map(item => item.trim()).filter(Boolean))];
      if (items.length > field.max) {
        return { ok: false, error: 'too_many' };
      }
      return items.some(item => item.length > field.itemMax) ? { ok: false, error: 'too_long' } : { ok: true, value: items };
    }
    case 'choice': {
      const key = value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const choice = field.values.includes(key) ? key : field.aliases[key];
      return choice ? { ok: true, value: choice } : { ok: false, error: 'bad_choice' };
    }
  }
}

export type MappedRow = { values: Record<string, unknown>; errors: Record<string, CellError> };

/**
 * Where the rows go: the property's currency (prices are read in it; null for guests) and the country
 * whose local phone numbers get its code (the property's, or the group's single one; null: none).
 */
export type ImportPlace = { currency: string | null; country: string | null };

/**
 * One staged row through a mapping: each mapped field's value or error, the first and last names a full
 * name fills when they aren't mapped themselves, and `required` for required fields left blank.
 */
export function mapRow(entity: ImportEntity, mapping: ImportMapping, columns: readonly string[], cells: readonly string[], place: ImportPlace): MappedRow {
  const values: Record<string, unknown> = {};
  const errors: Record<string, CellError> = {};
  for (const field of IMPORT_FIELDS[entity]) {
    const map = mapping[field.key];
    if (!map) {
      continue;
    }
    const index = columns.indexOf(map.column);
    const result = convertCell(field, index < 0 ? '' : cells[index] ?? '', { format: map.format, ...place });
    if (result.ok) {
      values[field.key] = result.value;
    } else {
      errors[field.key] = result.error;
    }
  }
  for (const [full, [first, last]] of Object.entries(NAME_SPLITS)) {
    const name = values[full] as SplitName | null | undefined;
    if (name) {
      values[first] ??= name.first;
      values[last] ??= name.last || null;
    }
  }
  const blank = (key: string) => (values[key] ?? null) === null && !errors[key];
  for (const field of IMPORT_FIELDS[entity]) {
    if (field.required && blank(field.key)) {
      errors[field.key] = 'required';
    }
  }
  for (const group of ONE_OF[entity]) {
    if (group.every(blank)) {
      errors[group[0]!] = 'required';
    }
  }
  return { values, errors };
}

/**
 * Checks a mapping against an entity's fields and, given, the file's columns. Returns it with only known
 * fields (dates keep their format, other fields drop one) and the problems by field: `unknown`, `column`
 * (not in this file) and, with `complete`, `required` for a required field or group left unmapped.
 */
export function checkMapping(entity: ImportEntity, mapping: ImportMapping, options: { columns?: readonly string[]; complete: boolean }) {
  const fields = new Map(IMPORT_FIELDS[entity].map(field => [field.key, field]));
  const clean: ImportMapping = {};
  const errors: Record<string, string[]> = {};
  for (const [key, map] of Object.entries(mapping)) {
    const field = fields.get(key);
    if (!field) {
      errors[key] = ['unknown'];
    } else if (options.columns && !options.columns.includes(map.column)) {
      errors[key] = ['column'];
    } else {
      clean[key] = field.type === 'date' ? { column: map.column, format: map.format ?? 'ymd' } : { column: map.column };
    }
  }
  if (options.complete) {
    for (const field of fields.values()) {
      if (field.required && !clean[field.key]) {
        errors[field.key] ??= ['required'];
      }
    }
    for (const group of ONE_OF[entity]) {
      if (!group.some(key => clean[key])) {
        errors[group[0]!] ??= ['required'];
      }
    }
  }
  return { mapping: clean, errors };
}
