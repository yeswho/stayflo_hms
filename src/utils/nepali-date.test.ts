import { describe, expect, it } from 'vitest';
import { adToBs, bsToAd, daysInBsMonth, formatAd, formatBs, isAdInBsRange, isValidBsDate, toDevanagariDigits } from './nepali-date';
import { BS_FIRST_YEAR, BS_LAST_YEAR, BS_MONTH_DAYS } from './nepali-date-data';

const iso = (ad: string) => formatBs(adToBs(ad), { style: 'iso' });

// [AD, BS]. Historical anchors are public record; every pair was also checked against an independent
// converter anchored at a different epoch (BS 1970-01-01 = AD 1913-04-13).
const KNOWN_PAIRS: [string, string][] = [
  // Historical anchors
  ['1943-04-14', '2000-01-01'], // first day of the table
  ['1951-02-18', '2007-11-07'], // Democracy Day
  ['2008-05-28', '2065-02-15'], // Republic Day
  ['2015-09-20', '2072-06-03'], // Constitution Day
  ['2000-01-01', '2056-09-17'],
  ['1999-12-31', '2056-09-16'], // AD year boundary
  // Nepali New Year (Baisakh 1): year boundaries, including the 13 April years
  ['2013-04-14', '2070-01-01'],
  ['2014-04-14', '2071-01-01'],
  ['2015-04-14', '2072-01-01'],
  ['2016-04-13', '2073-01-01'],
  ['2017-04-14', '2074-01-01'],
  ['2018-04-14', '2075-01-01'],
  ['2019-04-14', '2076-01-01'],
  ['2020-04-13', '2077-01-01'],
  ['2021-04-14', '2078-01-01'],
  ['2022-04-14', '2079-01-01'],
  ['2023-04-14', '2080-01-01'],
  ['2024-04-13', '2081-01-01'],
  ['2025-04-14', '2082-01-01'],
  ['2026-04-14', '2083-01-01'],
  ['2024-04-12', '2080-12-30'], // last day of 2080
  // Shrawan 1: Nepal fiscal year starts
  ['2021-07-16', '2078-04-01'],
  ['2022-07-17', '2079-04-01'],
  ['2023-07-17', '2080-04-01'],
  ['2024-07-16', '2081-04-01'],
  ['2025-07-17', '2082-04-01'],
  ['2026-07-17', '2083-04-01'],
  // Month ends and starts
  ['2024-07-15', '2081-03-31'], // Ashadh 2081 has 31 days
  ['2025-07-16', '2082-03-32'], // Ashadh 2082 has 32
  ['2024-12-16', '2081-09-01'],
  ['2025-01-14', '2081-10-01'],
  ['2003-08-18', '2060-05-01'],
  // AD leap day and year boundary
  ['2024-02-29', '2080-11-17'],
  ['2025-12-31', '2082-09-16'],
  ['2026-01-01', '2082-09-17'],
  ['2026-12-07', '2083-08-21'],
  // Last day of the table
  ['2034-04-13', '2090-12-30'],
];

describe('AD ↔ BS', () => {
  it.each(KNOWN_PAIRS)('%s AD is %s BS, both ways', (ad, bs) => {
    const [year, month, day] = bs.split('-').map(Number) as [number, number, number];

    expect(iso(ad)).toBe(bs);
    expect(bsToAd({ year, month, day })).toBe(ad);
  });

  it('has at least 30 known pairs', () => {
    expect(KNOWN_PAIRS.length).toBeGreaterThanOrEqual(30);
  });

  it('round-trips every day of the table, and AD days stay consecutive', () => {
    let ad = '1943-04-14';
    for (let year = BS_FIRST_YEAR; year <= BS_LAST_YEAR; year++) {
      for (let month = 1; month <= 12; month++) {
        for (let day = 1; day <= daysInBsMonth(year, month); day++) {
          const bs = { year, month, day };

          expect(bsToAd(bs)).toBe(ad);
          expect(adToBs(ad)).toEqual(bs);

          ad = new Date(Date.parse(ad) + 86_400_000).toISOString().slice(0, 10);
        }
      }
    }

    expect(ad).toBe('2034-04-14');
  });

  it('has 365 or 366 days and months of 29–32 days in every year', () => {
    for (const months of BS_MONTH_DAYS) {
      expect(months).toHaveLength(12);
      expect(months.every(days => days >= 29 && days <= 32)).toBe(true);
      expect([365, 366]).toContain(months.reduce((a, b) => a + b, 0));
    }
  });

  it('rejects dates outside the table and invalid dates', () => {
    expect(() => adToBs('1943-04-13')).toThrow(RangeError);
    expect(() => adToBs('2034-04-14')).toThrow(RangeError);
    expect(() => adToBs('2026-02-30')).toThrow(RangeError);
    expect(() => adToBs('07/12/2026')).toThrow(RangeError);
    expect(() => bsToAd({ year: 2081, month: 3, day: 32 })).toThrow(RangeError);
    expect(() => bsToAd({ year: 2091, month: 1, day: 1 })).toThrow(RangeError);
    expect(() => bsToAd({ year: 2081, month: 13, day: 1 })).toThrow(RangeError);
    expect(() => daysInBsMonth(1999, 12)).toThrow(RangeError);
  });

  it('reports what can be converted', () => {
    expect(isAdInBsRange('2026-12-07')).toBe(true);
    expect(isAdInBsRange('2040-01-01')).toBe(false);
    expect(isValidBsDate({ year: 2082, month: 3, day: 32 })).toBe(true);
    expect(isValidBsDate({ year: 2081, month: 3, day: 32 })).toBe(false);
    expect(isValidBsDate({ year: 2081, month: 1, day: 0 })).toBe(false);
    expect(isValidBsDate({ year: 2081.5, month: 1, day: 1 })).toBe(false);
  });
});

describe('formatBs', () => {
  const bs = { year: 2081, month: 4, day: 1 };

  it('formats ISO, English and Nepali', () => {
    expect(formatBs(bs, { style: 'iso' })).toBe('2081-04-01');
    expect(formatBs(bs)).toBe('1 Shrawan 2081');
    expect(formatBs(bs, { locale: 'ne' })).toBe('२०८१ साउन १');
    expect(formatBs({ year: 2083, month: 12, day: 30 }, { locale: 'ne' })).toBe('२०८३ चैत ३०');
  });

  it('formats AD dates the same way everywhere', () => {
    expect(formatAd('2026-12-07')).toBe('7 Dec 2026');
    expect(formatAd('2024-07-16', 'ne')).toBe('२०२४ जुलाई १६');
    expect(formatAd('2025-01-01', 'ne')).toBe('२०२५ जनवरी १');
    expect(() => formatAd('2025-02-29')).toThrow(RangeError);
  });

  it('converts digits to Devanagari', () => {
    expect(toDevanagariDigits('2081/82 ref 0-9')).toBe('२०८१/८२ ref ०-९');
  });
});
