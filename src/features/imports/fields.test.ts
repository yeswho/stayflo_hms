import { describe, expect, it } from 'vitest';
import { checkMapping, convertCell, IMPORT_FIELDS, mapRow, parseCountry, parseDate, parsePrice, parseYesNo, splitName, suggestDateFormat } from './fields';
import { suggestMapping } from './suggest';

const field = (entity: keyof typeof IMPORT_FIELDS, key: string) => IMPORT_FIELDS[entity].find(f => f.key === key)!;

describe('dates (FR-15.2)', () => {
  it('reads AD dates in the order the format says, and a year-first date in any', () => {
    expect(parseDate('2026-12-08', 'ymd')).toBe('2026-12-08');
    expect(parseDate('2026/1/9 00:00', 'dmy')).toBe('2026-01-09');
    expect(parseDate('08/12/2026', 'dmy')).toBe('2026-12-08');
    expect(parseDate('12.08.2026', 'mdy')).toBe('2026-12-08');
    expect(parseDate('08/12/2026', 'ymd')).toBeNull();
  });

  it('refuses dates that don\'t exist', () => {
    expect(parseDate('31/02/2026', 'dmy')).toBeNull();
    expect(parseDate('2026-13-01', 'ymd')).toBeNull();
    expect(parseDate('8 Dec 2026', 'dmy')).toBeNull();
    expect(parseDate('08/12/26', 'dmy')).toBeNull();
  });

  it('converts BS to AD, in Latin or Devanagari digits', () => {
    // 1 Shrawan 2081 = 16 July 2024
    expect(parseDate('2081-04-01', 'bs')).toBe('2024-07-16');
    expect(parseDate('२०८१/०४/०१', 'bs')).toBe('2024-07-16');
    expect(parseDate('01/04/2081', 'bs')).toBe('2024-07-16');
    expect(parseDate('2081-04-33', 'bs')).toBeNull();
  });

  it('suggests the format from a column\'s values', () => {
    expect(suggestDateFormat(['2026-12-08', '2027-01-02'])).toBe('ymd');
    expect(suggestDateFormat(['2083-08-22'])).toBe('bs');
    expect(suggestDateFormat(['08/12/2026', '25/12/2026'])).toBe('dmy');
    expect(suggestDateFormat(['12/08/2026', '12/25/2026'])).toBe('mdy');
    expect(suggestDateFormat(['01/02/2026'])).toBe('dmy');
  });
});

describe('prices to minor units (FR-15.1 AC)', () => {
  it('turns NPR 450.50 into 45050', () => {
    expect(parsePrice('450.50', 'NPR')).toEqual({ ok: true, value: '45050' });
    expect(parsePrice('Rs. 1,00,000', 'NPR')).toEqual({ ok: true, value: '10000000' });
    expect(parsePrice('रु ४५०', 'NPR')).toEqual({ ok: true, value: '45000' });
    expect(parsePrice('1200/-', 'NPR')).toEqual({ ok: true, value: '120000' });
  });

  it('never rounds: too many decimals is an error', () => {
    expect(parsePrice('12.345', 'NPR')).toEqual({ ok: false, error: 'price_decimals' });
    expect(parsePrice('500.5', 'JPY')).toEqual({ ok: false, error: 'price_decimals' });
  });

  it('refuses what isn\'t a positive amount', () => {
    expect(parsePrice('free', 'NPR')).toEqual({ ok: false, error: 'bad_price' });
    expect(parsePrice('-50', 'NPR')).toEqual({ ok: false, error: 'bad_price' });
    expect(parsePrice('0.00', 'NPR')).toEqual({ ok: false, error: 'out_of_range' });
  });
});

describe('other transforms', () => {
  it('splits names, last word or "Last, First"', () => {
    expect(splitName('Ram Bahadur Thapa')).toEqual({ first: 'Ram Bahadur', last: 'Thapa' });
    expect(splitName('Thapa, Ram')).toEqual({ first: 'Ram', last: 'Thapa' });
    expect(splitName('Madonna')).toEqual({ first: 'Madonna', last: '' });
  });

  it('normalizes phones like the guest form (+977)', () => {
    expect(convertCell(field('guests', 'phone'), '984-1234567', { currency: null, country: 'NP' })).toEqual({ ok: true, value: '+9779841234567' });
    expect(convertCell(field('guests', 'phone'), '९८४१२३४५६७', { currency: null, country: 'NP' })).toEqual({ ok: true, value: '+9779841234567' });
    expect(convertCell(field('guests', 'phone'), 'call me', { currency: null, country: 'NP' })).toEqual({ ok: false, error: 'bad_phone' });
  });

  it('reads yes and no, veg and non-veg', () => {
    expect(['Yes', 'y', '1', 'VEG', 'Vegetarian'].map(parseYesNo)).toEqual([true, true, true, true, true]);
    expect(['no', 'N', '0', 'Non-Veg', 'nonveg'].map(parseYesNo)).toEqual([false, false, false, false, false]);
    expect(parseYesNo('maybe')).toBeNull();
  });

  it('reads countries by code, name or nationality', () => {
    expect(['np', 'Nepal', 'Nepali', 'United Kingdom', 'USA', 'Côte d’Ivoire'].map(parseCountry)).toEqual(['NP', 'NP', 'NP', 'GB', 'US', 'CI']);
    expect(parseCountry('Atlantis')).toBeNull();
  });

  it('uppercases codes and checks their shape, and bounds numbers', () => {
    expect(convertCell(field('rooms', 'room_type_code'), ' dlx ', { currency: null, country: 'NP' })).toEqual({ ok: true, value: 'DLX' });
    expect(convertCell(field('rooms', 'room_number'), '101 A', { currency: null, country: 'NP' })).toEqual({ ok: false, error: 'bad_code' });
    expect(convertCell(field('menu_items', 'avg_prep_minutes'), '15', { currency: null, country: 'NP' })).toEqual({ ok: true, value: 15 });
    expect(convertCell(field('menu_items', 'avg_prep_minutes'), '300', { currency: null, country: 'NP' })).toEqual({ ok: false, error: 'out_of_range' });
    expect(convertCell(field('menu_items', 'avg_prep_minutes'), '1.5', { currency: null, country: 'NP' })).toEqual({ ok: false, error: 'bad_number' });
    expect(convertCell(field('rooms', 'features'), 'balcony, mountain view; balcony', { currency: null, country: 'NP' })).toEqual({ ok: true, value: ['balcony', 'mountain view'] });
    expect(convertCell(field('guests', 'id_doc_type'), 'Driving License', { currency: null, country: 'NP' })).toEqual({ ok: true, value: 'driving_licence' });
  });
});

describe('mapping a row', () => {
  const columns = ['Guest', 'Mobile', 'Born (BS)', 'VIP'];

  it('fills first and last names from a full name, and reports bad cells by field', () => {
    const mapping = { full_name: { column: 'Guest' }, phone: { column: 'Mobile' }, dob: { column: 'Born (BS)', format: 'bs' as const }, vip: { column: 'VIP' } };

    expect(mapRow('guests', mapping, columns, ['Sita Sharma', '9801234567', '2050-01-01', 'maybe'], { currency: null, country: 'NP' })).toEqual({
      values: { full_name: { first: 'Sita', last: 'Sharma' }, first_name: 'Sita', last_name: 'Sharma', phone: '+9779801234567', dob: '1993-04-13' },
      errors: { vip: 'bad_yes_no' },
    });
  });

  it('marks required fields left blank, and a one-of group with neither', () => {
    const mapping = { category: { column: 'Cat' }, name: { column: 'Item' }, charge_code: { column: 'Code' }, price: { column: 'Price' } };

    expect(mapRow('menu_items', mapping, ['Cat', 'Item', 'Code', 'Price'], ['Mains', '', 'food', '450.50'], { currency: 'NPR', country: 'NP' })).toEqual({
      values: { category: 'Mains', name: null, charge_code: 'FOOD', price: '45050' },
      errors: { name: 'required' },
    });
    expect(mapRow('guests', { phone: { column: 'Mobile' } }, columns, ['', '9801234567', '', ''], { currency: null, country: 'NP' }).errors).toEqual({ full_name: 'required' });
  });

  it('checks a mapping: unknown fields, columns not in the file, required fields unmapped', () => {
    const result = checkMapping('reservations', { arrival: { column: 'In' }, nights: { column: 'Gone' }, colour: { column: 'In' } }, { columns: ['In', 'Name'], complete: true });

    expect(result.mapping).toEqual({ arrival: { column: 'In', format: 'ymd' } });
    expect(result.errors).toEqual({ nights: ['column'], colour: ['unknown'], room_type_code: ['required'], departure: ['required'], guest_name: ['required'] });
  });
});

describe('auto-suggest', () => {
  it('matches the headings an old PMS exports', () => {
    const columns = ['Room No.', 'Room Type', 'Floor', 'Amenities', 'Remarks'];

    expect(suggestMapping('rooms', columns, [])).toEqual({
      room_number: { column: 'Room No.' },
      room_type_code: { column: 'Room Type' },
      floor: { column: 'Floor' },
      features: { column: 'Amenities' },
    });
  });

  it('gives each column one field, best match first, and suggests date formats from the values', () => {
    const columns = ['Guest Name', 'Check-In', 'CheckOut', 'Email', 'Mobile', 'Type', 'Booking No'];
    const samples = [['Sita Sharma', '2083-08-22', '2083-08-25', 'sita@example.com', '9801234567', 'DLX', 'B-1']];

    expect(suggestMapping('reservations', columns, samples)).toEqual({
      guest_name: { column: 'Guest Name' },
      arrival: { column: 'Check-In', format: 'bs' },
      departure: { column: 'CheckOut', format: 'bs' },
      guest_email: { column: 'Email' },
      guest_phone: { column: 'Mobile' },
      room_type_code: { column: 'Type' },
      external_ref: { column: 'Booking No' },
    });
  });

  it('reads Nepali headings, and leaves strangers alone', () => {
    expect(suggestMapping('guests', ['नाम', 'फोन', 'Favourite colour'], [])).toEqual({ full_name: { column: 'नाम' }, phone: { column: 'फोन' } });
  });
});
