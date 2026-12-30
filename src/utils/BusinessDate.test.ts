import { describe, expect, it } from 'vitest';
import { addDays, dateInTimeZone, daysBetween, isValidTimeZone, timeInTimeZone } from './BusinessDate';

describe('dateInTimeZone', () => {
  it('handles Kathmandu\'s +05:45 offset at midnight', () => {
    // 18:14Z is 23:59 in Kathmandu; 18:15Z is 00:00 the next day
    expect(dateInTimeZone(new Date('2026-12-06T18:14:59Z'), 'Asia/Kathmandu')).toBe('2026-12-06');
    expect(dateInTimeZone(new Date('2026-12-06T18:15:00Z'), 'Asia/Kathmandu')).toBe('2026-12-07');
  });

  it('can differ from the UTC date in either direction', () => {
    const instant = new Date('2026-12-07T02:00:00Z');

    expect(dateInTimeZone(instant, 'UTC')).toBe('2026-12-07');
    expect(dateInTimeZone(instant, 'America/New_York')).toBe('2026-12-06');
    expect(dateInTimeZone(new Date('2026-12-06T22:00:00Z'), 'Asia/Kathmandu')).toBe('2026-12-07');
  });
});

describe('timeInTimeZone', () => {
  it('gives the 24-hour wall clock, midnight as 00:00', () => {
    expect(timeInTimeZone(new Date('2026-12-09T03:15:00Z'), 'Asia/Kathmandu')).toBe('09:00');
    expect(timeInTimeZone(new Date('2026-12-06T18:15:00Z'), 'Asia/Kathmandu')).toBe('00:00');
    expect(timeInTimeZone(new Date('2026-12-06T17:59:00Z'), 'Asia/Kathmandu')).toBe('23:44');
  });
});

describe('isValidTimeZone', () => {
  it('accepts IANA zones and rejects anything else', () => {
    expect(isValidTimeZone('Asia/Kathmandu')).toBe(true);
    expect(isValidTimeZone('Asia/Katmandu')).toBe(true); // legacy alias, still valid
    expect(isValidTimeZone('Nepal/Pokhara')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('addDays and daysBetween', () => {
  it('crosses month, year and leap-day boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-12-08', 730)).toBe('2028-12-07');
  });

  it('counts days in either direction and round-trips with addDays', () => {
    expect(daysBetween('2026-12-08', '2028-12-07')).toBe(730);
    expect(daysBetween('2026-12-08', '2026-12-01')).toBe(-7);
    expect(addDays('2026-03-29', daysBetween('2026-03-29', '2026-10-25'))).toBe('2026-10-25');
  });

  it('rejects malformed or impossible dates', () => {
    expect(() => addDays('2026-02-30', 1)).toThrow(RangeError);
    expect(() => daysBetween('8/12/2026', '2026-12-08')).toThrow(RangeError);
  });
});
