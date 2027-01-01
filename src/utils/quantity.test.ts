import { describe, expect, it } from 'vitest';
import { averageCost, fromMilli, lineAmount, toMilli, valueOut } from './quantity';

describe('quantities (Units 15.1, 15.4)', () => {
  it('reads and writes thousandths, signs included', () => {
    expect(toMilli('2.5')).toBe(2500n);
    expect(toMilli('0.001')).toBe(1n);
    expect(() => toMilli('1.2345')).toThrow();
    expect(fromMilli(2500n)).toBe('2.5');
    expect(fromMilli(3000n)).toBe('3');
    expect(fromMilli(-500n)).toBe('-0.5');
    expect(fromMilli(-12345n)).toBe('-12.345');
    expect(lineAmount(1500n, 667n)).toBe(1001n);
  });

  it('values stock leaving at moving average cost, the last unit taking what is left', () => {
    const balance = { quantityMilli: 300n, valueMinor: 1000n };

    expect(valueOut(balance, 100n)).toBe(333n);
    expect(valueOut({ quantityMilli: 200n, valueMinor: 667n }, 100n)).toBe(334n);
    expect(valueOut({ quantityMilli: 100n, valueMinor: 333n }, 100n)).toBe(333n);
    expect(() => valueOut(balance, 301n)).toThrow();
    expect(() => valueOut(balance, 0n)).toThrow();
    expect(averageCost({ quantityMilli: 100000n, valueMinor: 1250000n })).toBe(12500n);
    expect(averageCost({ quantityMilli: 0n, valueMinor: 0n })).toBeNull();
  });
});
