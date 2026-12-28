import { describe, expect, it } from 'vitest';
import { fiscalYearOf } from './fiscal-year';

describe('fiscalYearOf — Nepal (Shrawan–Ashadh)', () => {
  it.each([
    // [AD date, label, start, end]
    ['2025-07-16', '2081/82', '2024-07-16', '2025-07-16'], // last day of Ashadh 2082 (32 days)
    ['2025-07-17', '2082/83', '2025-07-17', '2026-07-16'], // Shrawan 1 2082
    ['2024-07-15', '2080/81', '2023-07-17', '2024-07-15'], // last day of Ashadh 2081 (31 days)
    ['2024-07-16', '2081/82', '2024-07-16', '2025-07-16'], // Shrawan 1 2081
    ['2026-12-07', '2083/84', '2026-07-17', expect.any(String)],
    ['2026-01-01', '2082/83', '2025-07-17', '2026-07-16'], // AD new year doesn't start a Nepal FY
    ['2026-04-14', '2082/83', '2025-07-17', '2026-07-16'], // nor does Baisakh 1 (BS new year)
    ['2026-04-13', '2082/83', '2025-07-17', '2026-07-16'],
  ])('%s is in FY %s', (date, label, start, end) => {
    expect(fiscalYearOf('nepal', date)).toEqual({ label, start, end });
  });

  it('handles the first and last fiscal years the table can describe', () => {
    expect(fiscalYearOf('nepal', '1943-07-20')).toMatchObject({ label: '2000/01', start: '1943-07-16' }); // 14 Apr 1943 + 30 + 32 + 31 days
    expect(fiscalYearOf('nepal', '2033-07-01')).toMatchObject({ label: '2089/90' });
  });

  it('covers every day exactly once: consecutive fiscal years touch without gaps', () => {
    let fy = fiscalYearOf('nepal', '2013-07-20');
    while (fy.end < '2033-01-01') {
      const next = fiscalYearOf('nepal', new Date(Date.parse(fy.end) + 86_400_000).toISOString().slice(0, 10));

      expect(Number(next.label.slice(0, 4))).toBe(Number(fy.label.slice(0, 4)) + 1);

      fy = next;
    }
  });

  it('refuses dates whose fiscal year starts or ends outside the BS table', () => {
    expect(() => fiscalYearOf('nepal', '2033-08-01')).toThrow(RangeError); // FY 2090/91 ends in BS 2091
    expect(() => fiscalYearOf('nepal', '1943-04-14')).toThrow(RangeError); // FY 1999/2000 starts in BS 1999
  });
});

describe('fiscalYearOf — April to March (India, Unit 8.1)', () => {
  it.each([
    ['2026-03-31', '2025-26', '2025-04-01', '2026-03-31'],
    ['2026-04-01', '2026-27', '2026-04-01', '2027-03-31'],
    ['2026-12-07', '2026-27', '2026-04-01', '2027-03-31'],
    ['2099-06-01', '2099-00', '2099-04-01', '2100-03-31'],
  ])('%s is in %s', (date, label, start, end) => {
    expect(fiscalYearOf('april', date)).toEqual({ label, start, end });
  });
});

describe('fiscalYearOf — Gregorian', () => {
  it.each([
    ['2026-01-01', '2026'],
    ['2026-12-31', '2026'],
    ['2027-01-01', '2027'],
  ])('%s is in %s', (date, label) => {
    expect(fiscalYearOf('gregorian', date)).toEqual({ label, start: `${label}-01-01`, end: `${label}-12-31` });
  });

  it('rejects a malformed date', () => {
    expect(() => fiscalYearOf('gregorian', '2026/01/01')).toThrow(RangeError);
  });
});
