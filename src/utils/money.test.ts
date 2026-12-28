import { describe, expect, it } from 'vitest';
import { allocate, convertAt, divRoundHalfUp, formatMoney, minorDigits, percentOf, toDecimalString, toMinor } from './money';

describe('toMinor / toDecimalString', () => {
  it.each([
    ['1234.5', 'NPR', 123450n],
    ['1234.50', 'NPR', 123450n],
    ['0.01', 'NPR', 1n],
    ['-0.75', 'NPR', -75n],
    ['100000', 'NPR', 10000000n],
    ['  12.3 ', 'NPR', 1230n],
    ['1500', 'JPY', 1500n],
    ['1.234', 'KWD', 1234n],
    ['90071992547409.93', 'NPR', 9007199254740993n], // beyond Number.MAX_SAFE_INTEGER: exact
  ])('parses %s %s', (text, currency, minor) => {
    expect(toMinor(text, currency)).toBe(minor);
  });

  it.each(['1,000', '1e3', '.5', '1.', '', 'abc', '--1', '1.001', 'NaN', 'Infinity'])('rejects %j', (text) => {
    expect(() => toMinor(text, 'NPR')).toThrow(RangeError);
  });

  it('rejects decimals a currency doesn\'t have', () => {
    expect(() => toMinor('1.5', 'JPY')).toThrow(RangeError);
  });

  it.each([
    [123450n, 'NPR', '1234.50'],
    [1n, 'NPR', '0.01'],
    [-5n, 'NPR', '-0.05'],
    [0n, 'NPR', '0.00'],
    [1500n, 'JPY', '1500'],
    [9007199254740993n, 'NPR', '90071992547409.93'],
  ])('writes %s %s as %s', (minor, currency, text) => {
    expect(toDecimalString(minor, currency)).toBe(text);
    expect(toMinor(text, currency)).toBe(minor);
  });

  it('knows minor units per currency', () => {
    expect([minorDigits('NPR'), minorDigits('USD'), minorDigits('JPY'), minorDigits('KWD')]).toEqual([2, 2, 0, 3]);
  });
});

describe('rounding half-up (away from zero)', () => {
  it.each([
    [5n, 10n, 1n], // 0.5 → 1
    [4n, 10n, 0n], // 0.4 → 0
    [15n, 10n, 2n], // 1.5 → 2
    [25n, 10n, 3n], // 2.5 → 3, not banker's 2
    [-5n, 10n, -1n], // symmetric for reversals
    [-25n, 10n, -3n],
    [5n, -10n, -1n],
    [0n, 7n, 0n],
    [10n, 3n, 3n],
    [20n, 3n, 7n],
  ])('%s / %s → %s', (n, d, q) => {
    expect(divRoundHalfUp(n, d)).toBe(q);
  });

  it('refuses division by zero', () => {
    expect(() => divRoundHalfUp(1n, 0n)).toThrow(RangeError);
  });
});

describe('percentOf (basis points)', () => {
  it('computes Nepal service charge then VAT on NPR 10,000 (ARCHITECTURE §7 example)', () => {
    const room = toMinor('10000', 'NPR');
    const serviceCharge = percentOf(room, 1000);
    const vat = percentOf(room + serviceCharge, 1300);

    expect(toDecimalString(serviceCharge, 'NPR')).toBe('1000.00');
    expect(toDecimalString(vat, 'NPR')).toBe('1430.00');
  });

  it.each([
    [1n, 5000, 1n], // 0.5 paisa → 1
    [1n, 4999, 0n],
    [3333n, 1300, 433n], // 433.29
    [3335n, 1300, 434n], // 433.55
    [3846n, 1300, 500n], // 499.98
    [-3335n, 1300, -434n], // reversal mirrors the charge
    [12345n, 0, 0n],
    [12345n, 10000, 12345n],
  ])('%s × %s bps → %s', (amount, bps, result) => {
    expect(percentOf(amount, bps)).toBe(result);
  });

  it('only takes whole basis points', () => {
    expect(() => percentOf(100n, 12.5)).toThrow(RangeError);
  });
});

describe('allocate', () => {
  it.each([
    [100n, [1, 1, 1], [34n, 33n, 33n]],
    [101n, [1, 1], [51n, 50n]],
    [5n, [3, 7], [2n, 3n]], // 1.5 / 3.5: tie on remainder → first part
    [1000n, [1, 2, 3], [167n, 333n, 500n]],
    [0n, [1, 2], [0n, 0n]],
    [7n, [0, 1], [0n, 7n]],
    [-100n, [1, 1, 1], [-34n, -33n, -33n]],
    [10n, [5n, 5n], [5n, 5n]],
  ])('allocates %s by %s as %s', (total, weights, parts) => {
    expect(allocate(total, weights)).toEqual(parts);
  });

  it('always sums to the total', () => {
    const weights = [[1, 1, 1], [3, 0, 7, 2], [1, 999], [2, 2, 2, 2, 2, 2, 2]];
    for (const total of [0n, 1n, 2n, 99n, 100n, 101n, 12_345_67n, -7n, 9007199254740993n]) {
      for (const w of weights) {
        const parts = allocate(total, w);

        expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
        expect(parts).toHaveLength(w.length);
      }
    }
  });

  it('rejects empty, negative or all-zero weights', () => {
    expect(() => allocate(10n, [])).toThrow(RangeError);
    expect(() => allocate(10n, [1, -1])).toThrow(RangeError);
    expect(() => allocate(10n, [0, 0])).toThrow(RangeError);
  });
});

describe('formatMoney', () => {
  it.each([
    [1_00_000_00n, 'NPR', 'en', 'NPR 1,00,000.00'],
    [1_00_00_000_50n, 'NPR', 'en', 'NPR 1,00,00,000.50'],
    [12_34_567_89n, 'NPR', 'en', 'NPR 12,34,567.89'],
    [999_99n, 'NPR', 'en', 'NPR 999.99'],
    [1_000_00n, 'NPR', 'en', 'NPR 1,000.00'],
    [5n, 'NPR', 'en', 'NPR 0.05'],
    [1_00_000_00n, 'NPR', 'ne', 'रु. १,००,०००.००'],
    [-1_234_50n, 'NPR', 'en', '-NPR 1,234.50'],
    [-1_234_50n, 'NPR', 'ne', '-रु. १,२३४.५०'],
    [9007199254740993n, 'NPR', 'en', 'NPR 9,00,71,99,25,47,409.93'], // exact beyond 2^53
    [150_000n, 'JPY', 'en', 'JPY 150,000'], // thousands outside South Asia
    [1_000_000_00n, 'USD', 'en', 'USD 1,000,000.00'],
    [7_500_00n, 'INR', 'en', '₹7,500.00'],
    [1_00_00_000_00n, 'INR', 'en', '₹1,00,00,000.00'],
    [-2_500_50n, 'INR', 'ne', '-₹२,५००.५०'],
    [1_234_56n, 'USD', 'ne', 'USD १,२३४.५६'],
  ] as const)('%s %s in %s → %s', (minor, currency, locale, text) => {
    expect(formatMoney(minor, currency, locale)).toBe(text);
  });

  it('leaves the symbol out for a column that names the currency', () => {
    expect(formatMoney(12_34_567_89n, 'NPR', 'en', { symbol: false })).toBe('12,34,567.89');
    expect(formatMoney(1_00_000_00n, 'NPR', 'ne', { symbol: false })).toBe('१,००,०००.००');
  });
});

describe('convertAt (FX, Unit 4.4)', () => {
  it('converts exactly, rounding half away from zero', () => {
    expect(convertAt(100_00n, 'USD', '133.25', 'NPR')).toBe(13_325_00n);
    expect(convertAt(1n, 'USD', '133.255', 'NPR')).toBe(133n); // 1.33255 → 1.33
    expect(convertAt(3n, 'USD', '133.255', 'NPR')).toBe(400n); // 3.99765 → 4.00
    expect(convertAt(50n, 'INR', '1.6', 'NPR')).toBe(80n);
  });

  it('handles currencies with other minor units', () => {
    expect(convertAt(1000n, 'JPY', '0.893', 'NPR')).toBe(893_00n);
    expect(convertAt(1_000n, 'KWD', '434.5', 'NPR')).toBe(434_50n);
  });

  it('refuses a rate that is not a plain decimal', () => {
    expect(() => convertAt(1n, 'USD', '1e3', 'NPR')).toThrow(RangeError);
    expect(() => convertAt(1n, 'USD', '1.1234567', 'NPR')).toThrow(RangeError);
  });
});
