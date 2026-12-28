import type { Market } from '@/utils/markets';
import { z } from 'zod';
import { COUNTRY_CODES } from '@/utils/countries';
import { marketOf, MARKETS } from '@/utils/markets';

// Guest inputs and pure helpers (PRD FR-5.1–5.2). Shared by the service, actions and the guest form.

export const ID_DOC_TYPES = ['citizenship', 'passport', 'driving_licence', 'national_id', 'voter_id', 'other'] as const;

/** The PII fields: only `guest.pii.read` may see or change them (PRD §3, FR-5.3 AC). */
export const PII_FIELDS = ['idDocNumber', 'passportNo', 'visaNo'] as const;
export type PiiField = (typeof PII_FIELDS)[number];

/** How a market's local numbers look (Unit 8.1): a mobile, a landline with its trunk `0`, the code without `+`. */
const LOCAL_PHONE: Partial<Record<Market, { mobile: RegExp; trunk: RegExp; withCode: RegExp }>> = {
  NP: { mobile: /^9\d{9}$/, trunk: /^0[1-9]\d{5,8}$/, withCode: /^977\d{8,10}$/ },
  IN: { mobile: /^[6-9]\d{9}$/, trunk: /^0[1-9]\d{9}$/, withCode: /^91\d{10}$/ },
};

/**
 * A phone number in one comparable form, or null if it isn't one. Spaces, dashes, dots and brackets go;
 * `00` becomes `+`. A local number of `country`'s market gets its code: a Nepali mobile (10 digits from 9)
 * or landline (trunk `0`) `+977`, an Indian mobile (10 digits from 6–9) or landline `+91`. Numbers with
 * a `+`, and local numbers anywhere else (or with no country), are kept as typed.
 */
export function normalizePhone(raw: string, country: string | null): string | null {
  let value = raw.trim().replace(/[\s\-.()/]/g, '');
  if (value.startsWith('00')) {
    value = `+${value.slice(2)}`;
  }
  const market = country ? marketOf(country) : null;
  const local = market ? LOCAL_PHONE[market] : undefined;
  if (local && !value.startsWith('+')) {
    const code = MARKETS[market!].dialCode!;
    if (local.mobile.test(value)) {
      value = `+${code}${value}`;
    } else if (local.trunk.test(value)) {
      value = `+${code}${value.slice(1)}`;
    } else if (local.withCode.test(value)) {
      value = `+${value}`;
    }
  }
  return /^\+?\d{6,15}$/.test(value) ? value : null;
}

/** The country whose local numbers the guest form completes (`normalizePhone`); '' or absent: none. */
const phoneCountry = z.union([z.literal(''), z.string().regex(/^[A-Z]{2}$/)]).optional().transform(value => value || null);

/**
 * Stores the phone in its normalized form for the form's `phoneCountry`, then drops that field. At the
 * object level because the country is a sibling field; the format itself is checked on the field (a
 * country only adds a code, never makes a number valid or invalid).
 */
function withPhone<T extends { phone: string | null; phoneCountry: string | null }>(input: T): Omit<T, 'phone' | 'phoneCountry'> & { phone: string | null } {
  const { phoneCountry: country, phone, ...rest } = input;
  return { ...rest, phone: phone === '' || phone === null ? null : normalizePhone(phone, country) };
}

/** Text fields: trimmed, and empty means "not given". */
// An optional field arrives empty from a form (`''`) or already parsed (`null`): staff forms check with this
// schema in the browser and send the parsed values, which the action parses again. Both mean "not given".
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value)).nullable();

const PiiText = optionalText(50);

const GuestFields = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100),
  email: z.string().trim().toLowerCase().max(254).refine(value => value === '' || z.email().safeParse(value).success).transform(value => (value === '' ? null : value)).nullable(),
  phone: z.string().trim().max(30).refine(value => value === '' || normalizePhone(value, null) !== null).nullable(),
  phoneCountry,
  nationality: z.union([z.literal(''), z.enum(COUNTRY_CODES as [string, ...string[]])]).transform(value => (value === '' ? null : value)).nullable(),
  idDocType: z.union([z.literal(''), z.enum(ID_DOC_TYPES)]).transform(value => (value === '' ? null : value)).nullable(),
  dob: z.union([z.literal(''), z.iso.date()]).transform(value => (value === '' ? null : value)).nullable(),
  address: z.object({ line: z.string().trim().max(200), city: z.string().trim().max(100), country: z.string().trim().max(100) }),
  company: optionalText(200),
  notes: optionalText(2000),
  vip: z.boolean(),
  marketingConsent: z.boolean(),
  // Present only when the user can see PII and chose to change it; absent means "keep what is on file"
  idDocNumber: PiiText.optional(),
  passportNo: PiiText.optional(),
  visaNo: PiiText.optional(),
});

/** The most ID scans one guest profile keeps (as a registration does). */
export const MAX_GUEST_ID_SCANS = 4;

/**
 * What staff must give for a guest they book or check in: a first name, a phone number and a nationality
 * (the police register needs it). Rows from a data import may lack them (`ImportedGuestInput`).
 */
const Required = {
  phone: z.string().trim().max(30).refine(value => normalizePhone(value, null) !== null),
  nationality: z.enum(COUNTRY_CODES as [string, ...string[]]),
  /** ID scan references uploaded for this profile; with `guest.pii.read`. Absent means "keep what is on file". */
  idScanKeys: z.array(z.string().max(300)).max(MAX_GUEST_ID_SCANS).optional(),
};

/** Set after the user has seen the possible duplicates and still wants a new profile. */
const ignoreDuplicates = z.boolean().default(false);

export const CreateGuestInput = GuestFields.extend({ ...Required, ignoreDuplicates }).transform(withPhone);

/** A guest from a data import (FR-15): only the first name is required, as in the old system's records. */
export const ImportedGuestInput = GuestFields.extend({ ignoreDuplicates }).transform(withPhone);

/** What the service stores: a form's guest, or an imported one. */
export type CreateGuestData = z.output<typeof ImportedGuestInput> & { idScanKeys?: string[] };

export const UpdateGuestInput = GuestFields.extend({ ...Required, id: z.uuid() }).transform(withPhone);
export type UpdateGuestData = z.output<typeof UpdateGuestInput>;

/** Open one of a guest's ID scans (`guest.pii.read`, audited). */
export const OpenGuestIdScanInput = z.object({ id: z.uuid(), key: z.string().max(300) });
export type OpenGuestIdScanData = z.output<typeof OpenGuestIdScanInput>;

/** Ask where to upload one ID scan for a guest profile. */
export const GuestIdScanUploadInput = z.object({ contentType: z.string().max(100), bytes: z.number().int().min(1) });

export const GuestIdInput = z.object({ id: z.uuid() });

/** A search string split for the guest search: an email, a phone number, or one or two name parts. */
export type GuestSearch
  = | { kind: 'all' }
    | { kind: 'email'; prefix: string }
    | { kind: 'confirmation'; prefix: string }
    | { kind: 'phone'; prefixes: string[] }
    | { kind: 'name'; parts: string[] };

export function parseGuestSearch(raw: string): GuestSearch {
  const q = raw.trim().toLowerCase();
  if (q === '') {
    return { kind: 'all' };
  }
  if (q.includes('@')) {
    return { kind: 'email', prefix: q };
  }
  // A confirmation number (`POK-100001`, Unit 2.2), or the start of one
  if (/^[a-z]{3}-\d{0,9}$/.test(q)) {
    return { kind: 'confirmation', prefix: q.toUpperCase() };
  }
  const digits = q.replace(/[\s\-.()/]/g, '');
  if (/^\+?\d{3,15}$/.test(digits)) {
    const plain = digits.replace(/^\+/, '').replace(/^00/, '');
    // A local number typed without the country code matches the stored form in every market too
    const local = plain.replace(/^0(?=[1-9])/, '');
    const markets = Object.values(MARKETS).flatMap(m => (m.dialCode ? [`+${m.dialCode}${local}`] : []));
    return { kind: 'phone', prefixes: [...new Set([`+${plain}`, ...markets, plain])] };
  }
  return { kind: 'name', parts: q.split(/\s+/).slice(0, 3) };
}

/** A stored phone number grouped for reading: `+977 980-123 4567`, `+977 1-4412345`, `+91 98765 43210`; others as stored. */
export function formatPhone(phone: string): string {
  const mobile = /^\+977(9\d{2})(\d{3})(\d{4})$/.exec(phone);
  if (mobile) {
    return `+977 ${mobile[1]}-${mobile[2]} ${mobile[3]}`;
  }
  const landline = /^\+977(1|[2-8]\d)(\d{5,7})$/.exec(phone);
  if (landline) {
    return `+977 ${landline[1]}-${landline[2]}`;
  }
  const india = /^\+91([6-9]\d{4})(\d{5})$/.exec(phone);
  return india ? `+91 ${india[1]} ${india[2]}` : phone;
}
