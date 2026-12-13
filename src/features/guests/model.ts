import { z } from 'zod';
import { COUNTRY_CODES } from './countries';

// Guest inputs and pure helpers (PRD FR-5.1–5.2). Shared by the service, actions and the guest form.

export const ID_DOC_TYPES = ['citizenship', 'passport', 'driving_licence', 'national_id', 'voter_id', 'other'] as const;

/** The PII fields: only `guest.pii.read` may see or change them (PRD §3, FR-5.3 AC). */
export const PII_FIELDS = ['idDocNumber', 'passportNo', 'visaNo'] as const;
export type PiiField = (typeof PII_FIELDS)[number];

/**
 * A phone number in one comparable form, or null if it isn't one. Spaces, dashes, dots and brackets go;
 * `00` becomes `+`; a Nepali mobile (10 digits from 9) or a landline with its trunk `0` gets `+977`.
 * Other numbers without a country code are kept as digits.
 */
export function normalizePhone(raw: string): string | null {
  let value = raw.trim().replace(/[\s\-.()/]/g, '');
  if (value.startsWith('00')) {
    value = `+${value.slice(2)}`;
  }
  if (/^9\d{9}$/.test(value)) {
    value = `+977${value}`;
  } else if (/^0[1-9]\d{5,8}$/.test(value)) {
    value = `+977${value.slice(1)}`;
  } else if (/^977\d{8,10}$/.test(value)) {
    value = `+${value}`;
  }
  return /^\+?\d{6,15}$/.test(value) ? value : null;
}

/** Text fields: trimmed, and empty means "not given". */
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value));

const PiiText = optionalText(50);

const GuestFields = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().max(100),
  email: z.string().trim().toLowerCase().max(254).refine(value => value === '' || z.email().safeParse(value).success).transform(value => (value === '' ? null : value)),
  phone: z.string().trim().max(30).refine(value => value === '' || normalizePhone(value) !== null).transform(value => (value === '' ? null : normalizePhone(value))),
  nationality: z.union([z.literal(''), z.enum(COUNTRY_CODES as [string, ...string[]])]).transform(value => (value === '' ? null : value)),
  idDocType: z.union([z.literal(''), z.enum(ID_DOC_TYPES)]).transform(value => (value === '' ? null : value)),
  dob: z.union([z.literal(''), z.iso.date()]).transform(value => (value === '' ? null : value)),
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
  phone: z.string().trim().max(30).refine(value => normalizePhone(value) !== null).transform(value => normalizePhone(value)),
  nationality: z.enum(COUNTRY_CODES as [string, ...string[]]),
  /** ID scan references uploaded for this profile; with `guest.pii.read`. Absent means "keep what is on file". */
  idScanKeys: z.array(z.string().max(300)).max(MAX_GUEST_ID_SCANS).optional(),
};

/** Set after the user has seen the possible duplicates and still wants a new profile. */
const ignoreDuplicates = z.boolean().default(false);

export const CreateGuestInput = GuestFields.extend({ ...Required, ignoreDuplicates });

/** A guest from a data import (FR-15): only the first name is required, as in the old system's records. */
export const ImportedGuestInput = GuestFields.extend({ ignoreDuplicates });

/** What the service stores: a form's guest, or an imported one. */
export type CreateGuestData = z.output<typeof ImportedGuestInput> & { idScanKeys?: string[] };

export const UpdateGuestInput = GuestFields.extend({ ...Required, id: z.uuid() });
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
    // A local number typed without the country code matches the stored +977 form too
    const local = plain.replace(/^0(?=[1-9])/, '');
    return { kind: 'phone', prefixes: [...new Set([`+${plain}`, `+977${local}`, plain])] };
  }
  return { kind: 'name', parts: q.split(/\s+/).slice(0, 3) };
}

/** A stored phone number grouped for reading: `+977 980-123 4567`, `+977 1-4412345`; others as stored. */
export function formatPhone(phone: string): string {
  const mobile = /^\+977(9\d{2})(\d{3})(\d{4})$/.exec(phone);
  if (mobile) {
    return `+977 ${mobile[1]}-${mobile[2]} ${mobile[3]}`;
  }
  const landline = /^\+977(1|[2-8]\d)(\d{5,7})$/.exec(phone);
  return landline ? `+977 ${landline[1]}-${landline[2]}` : phone;
}
