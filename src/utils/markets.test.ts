import { describe, expect, it } from 'vitest';
import { isCountryCode, isValidGstin, marketOf, MARKETS, normalizeTaxId, taxIdError } from './markets';

describe('markets (Unit 8.1)', () => {
  it('maps a country to its market, everything else to OTHER', () => {
    expect(marketOf('NP')).toBe('NP');
    expect(marketOf('IN')).toBe('IN');
    expect(marketOf('GB')).toBe('OTHER');
    expect(MARKETS.IN).toMatchObject({ currency: 'INR', timezone: 'Asia/Kolkata', fiscalCalendar: 'april', taxId: 'gstin', dialCode: '91' });
    expect(MARKETS.OTHER).toMatchObject({ currency: null, timezone: null, fiscalCalendar: 'gregorian', taxId: 'tax_id' });
  });

  it('knows ISO country codes', () => {
    expect(isCountryCode('NP')).toBe(true);
    expect(isCountryCode('US')).toBe(true);
    expect(isCountryCode('XX')).toBe(false);
    expect(isCountryCode('np')).toBe(false);
  });

  it('checks a GSTIN\'s shape and its check character', () => {
    expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true);
    expect(isValidGstin('29AAGCB1286Q1Z0')).toBe(true);
    // One character changed: the check character no longer fits
    expect(isValidGstin('27AAPFU0939F1ZW')).toBe(false);
    expect(isValidGstin('27AAPFU0939F1V')).toBe(false);
    expect(isValidGstin('2AAAPFU0939F1ZV')).toBe(false);
  });

  it('normalizes a tax ID and names what is wrong with it for the market', () => {
    expect(normalizeTaxId(' 27aapfu 0939f1zv ')).toBe('27AAPFU0939F1ZV');
    expect(taxIdError('pan', '601234567')).toBeNull();
    expect(taxIdError('pan', '60123456')).toBe('pan');
    expect(taxIdError('gstin', '27AAPFU0939F1ZV')).toBeNull();
    expect(taxIdError('gstin', '601234567')).toBe('gstin');
    expect(taxIdError('tax_id', 'GB123456789')).toBeNull();
    expect(taxIdError('tax_id', 'DE-1234')).toBeNull();
    expect(taxIdError('tax_id', '-12')).toBe('format');
    expect(taxIdError('tax_id', 'A'.repeat(21))).toBe('format');
  });
});
