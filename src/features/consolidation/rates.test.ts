import { describe, expect, it } from 'vitest';
import { averageScaled, averageTable, convertMinor, formatScaled, nrbMid, pairKey, parseRate, rateText, resolveRate, tableOn } from './rates';

describe('exchange-rate arithmetic (Unit 11.4)', () => {
  it('reads and writes rates exactly, to eight places', () => {
    expect(parseRate('1.60075')).toBe(160_075_000n);
    expect(parseRate('1.60075000')).toBe(160_075_000n);
    expect(formatScaled(160_075_000n)).toBe('1.60075');
    expect(formatScaled(13_300_000_000n)).toBe('133');
    expect(() => parseRate('0')).toThrow();
    expect(() => parseRate('1.123456789')).toThrow();
    expect(() => parseRate('-1')).toThrow();
  });

  it('takes NRB\'s mid per one unit: INR per 100, JPY per 10', () => {
    expect(nrbMid('160.00', '160.15', 100)).toBe(160_075_000n);
    expect(nrbMid('9.23', '9.26', 10)).toBe(92_450_000n);
    expect(nrbMid('133.00', '133.60', 1)).toBe(13_330_000_000n);
  });

  it('converts with the pair, its inverse or a cross through NPR, rounding once in minor units', () => {
    const table = new Map([[pairKey('INR', 'NPR'), 160_075_000n], [pairKey('USD', 'NPR'), 13_330_000_000n]]);
    const inrToNpr = resolveRate(table, 'INR', 'NPR')!;
    const nprToInr = resolveRate(table, 'NPR', 'INR')!;
    const inrToUsd = resolveRate(table, 'INR', 'USD')!;

    expect(convertMinor(100_00n, 'INR', 'NPR', inrToNpr)).toBe(160_08n); // 160.075 → 160.08
    expect(convertMinor(160_08n, 'NPR', 'INR', nprToInr)).toBe(100_00n);
    expect(convertMinor(-100_00n, 'INR', 'NPR', inrToNpr)).toBe(-160_08n); // symmetric
    expect(convertMinor(1_000_000_00n, 'INR', 'USD', inrToUsd)).toBe(12_008_63n); // 1.60075 / 133.3
    expect(rateText(inrToUsd)).toBe('0.012009');
    expect(resolveRate(table, 'NPR', 'NPR')).toEqual({ num: 1n, den: 1n });
    expect(resolveRate(table, 'NPR', 'EUR')).toBeNull();
  });

  it('converts into a currency with other minor digits', () => {
    const table = new Map([[pairKey('JPY', 'NPR'), 92_450_000n]]);

    expect(convertMinor(1000n, 'JPY', 'NPR', resolveRate(table, 'JPY', 'NPR')!)).toBe(924_50n); // ¥1000 → 924.50
    expect(convertMinor(924_50n, 'NPR', 'JPY', resolveRate(table, 'NPR', 'JPY')!)).toBe(1000n);
  });

  it('averages daily rates to eight places', () => {
    expect(averageScaled([160_000_000n, 160_100_000n, 160_150_000n])).toBe(160_083_333n);
    expect(() => averageScaled([])).toThrow();
  });
});

describe('closing and average rate tables (Unit 11.4)', () => {
  const rows = [
    { rateDate: '2026-11-28', base: 'INR', quote: 'NPR', scaled: 159_000_000n },
    { rateDate: '2026-12-01', base: 'INR', quote: 'NPR', scaled: 160_000_000n },
    { rateDate: '2026-12-02', base: 'INR', quote: 'NPR', scaled: 161_000_000n },
    { rateDate: '2026-12-05', base: 'INR', quote: 'NPR', scaled: 165_000_000n },
    { rateDate: '2026-11-15', base: 'USD', quote: 'NPR', scaled: 13_300_000_000n },
  ];

  it('closes each pair on its latest rate up to the date', () => {
    expect(tableOn(rows, '2026-12-03')).toEqual(new Map([[pairKey('INR', 'NPR'), 161_000_000n], [pairKey('USD', 'NPR'), 13_300_000_000n]]));
    expect(tableOn(rows, '2026-11-01')).toEqual(new Map());
  });

  it('averages the period\'s days, falling back to the closing rate for a pair without any', () => {
    expect(averageTable(rows, '2026-12-01', '2026-12-04')).toEqual(new Map([[pairKey('INR', 'NPR'), 160_500_000n], [pairKey('USD', 'NPR'), 13_300_000_000n]]));
  });
});
