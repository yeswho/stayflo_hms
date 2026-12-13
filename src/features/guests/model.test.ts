import { describe, expect, it } from 'vitest';
import { CreateGuestInput, formatPhone, ImportedGuestInput, normalizePhone, parseGuestSearch, UpdateGuestInput } from './model';

describe('normalizePhone', () => {
  it.each([
    ['9801234567', '+9779801234567'],
    ['980-123 4567', '+9779801234567'],
    ['+977 980 1234567', '+9779801234567'],
    ['009779801234567', '+9779801234567'],
    ['9779801234567', '+9779801234567'],
    ['01-4412345', '+97714412345'],
    ['+44 (20) 7946 0958', '+442079460958'],
    ['5551234', '5551234'],
  ])('%s → %s', (raw, expected) => {
    expect(normalizePhone(raw)).toBe(expected);
  });

  it('rejects what is not a phone number', () => {
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('call me')).toBeNull();
    expect(normalizePhone('+1234567890123456')).toBeNull();
  });
});

describe('parseGuestSearch', () => {
  it('tells emails, phone numbers and names apart', () => {
    expect(parseGuestSearch('  ')).toEqual({ kind: 'all' });
    expect(parseGuestSearch('Asha@Ex')).toEqual({ kind: 'email', prefix: 'asha@ex' });
    expect(parseGuestSearch('pok-1000')).toEqual({ kind: 'confirmation', prefix: 'POK-1000' });
    expect(parseGuestSearch('Asha  Gurung')).toEqual({ kind: 'name', parts: ['asha', 'gurung'] });
    expect(parseGuestSearch('980 12')).toEqual({ kind: 'phone', prefixes: ['+98012', '+97798012', '98012'] });
    expect(parseGuestSearch('01-441')).toEqual({ kind: 'phone', prefixes: ['+01441', '+9771441', '01441'] });
  });
});

describe('CreateGuestInput', () => {
  const base = { firstName: ' Asha ', lastName: '', email: '', phone: '', nationality: '', idDocType: '', dob: '', address: { line: '', city: '', country: '' }, company: '', notes: '', vip: false, marketingConsent: false };

  it('turns empty optional fields into null and leaves PII out unless given', () => {
    const parsed = CreateGuestInput.parse({ ...base, phone: '980 123 4567', nationality: 'NP' });

    expect(parsed).toMatchObject({ firstName: 'Asha', phone: '+9779801234567', nationality: 'NP', email: null, dob: null, company: null, ignoreDuplicates: false });
    expect('passportNo' in parsed).toBe(false);
    expect('idScanKeys' in parsed).toBe(false);
    expect(CreateGuestInput.parse({ ...base, phone: '9801234567', nationality: 'NP', passportNo: ' ' }).passportNo).toBeNull();
  });

  it('requires a first name, phone and nationality from staff, but not from an import', () => {
    const result = CreateGuestInput.safeParse({ ...base, firstName: ' ' });

    expect(result.success || result.error.issues.map(issue => issue.path[0])).toEqual(['firstName', 'phone', 'nationality']);
    expect(UpdateGuestInput.safeParse({ ...base, id: '00000000-0000-4000-8000-000000000001' }).success).toBe(false);
    expect(ImportedGuestInput.parse(base)).toMatchObject({ phone: null, nationality: null });
  });

  it('rejects a bad email, phone or nationality', () => {
    const result = CreateGuestInput.safeParse({ ...base, email: 'asha@', phone: '12', nationality: 'XX' });

    expect(result.success || result.error.issues.map(issue => issue.path[0])).toEqual(['email', 'phone', 'nationality']);
  });
});

describe('formatPhone', () => {
  it('groups Nepali numbers and leaves others as stored', () => {
    expect(formatPhone('+9779801234567')).toBe('+977 980-123 4567');
    expect(formatPhone('+97714412345')).toBe('+977 1-4412345');
    expect(formatPhone('+442079460958')).toBe('+442079460958');
  });
});
