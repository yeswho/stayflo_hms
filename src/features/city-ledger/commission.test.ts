import { describe, expect, it } from 'vitest';
import { commissionOf, netOwed } from './commission';

// Agency commission arithmetic (Unit 12.2): a share of room revenue before tax, credited on the item.

describe('commissionOf', () => {
  it('takes the basis points of room revenue, rounded half-up in minor units', () => {
    // 10 % of NPR 8,000.00
    expect(commissionOf(8_000_00n, 1000, 11_074_00n)).toBe(800_00n);
    // 12.5 % of NPR 4,333.33 = 541.66625 → 541.67
    expect(commissionOf(4_333_33n, 1250, 5_000_00n)).toBe(541_67n);
    // 7.5 % of 0.10 = 0.0075 → 0.01 (half-up), of 0.06 = 0.0045 → 0.00
    expect(commissionOf(10n, 750, 100n)).toBe(1n);
    expect(commissionOf(6n, 750, 100n)).toBe(0n);
  });

  it('is never more than the item and never below zero', () => {
    // A window mostly paid at the desk: the item is smaller than the commission on its rooms
    expect(commissionOf(10_000_00n, 2000, 1_500_00n)).toBe(1_500_00n);
    // Rooms reversed after they were posted: no revenue, no commission
    expect(commissionOf(-2_000_00n, 1000, 1_000_00n)).toBe(0n);
    expect(commissionOf(0n, 1000, 1_000_00n)).toBe(0n);
    // No commission set, or nothing owed
    expect(commissionOf(8_000_00n, 0, 9_000_00n)).toBe(0n);
    expect(commissionOf(8_000_00n, 1000, 0n)).toBe(0n);
  });
});

describe('netOwed', () => {
  it('credits the commission not yet written off against what is open', () => {
    expect(netOwed({ openMinor: 11_074_00n, commissionMinor: 800_00n, commissionWrittenMinor: 0n })).toEqual({ netMinor: 10_274_00n, creditMinor: 800_00n });
    // Paid in part: the credit stays whole while the item still owes more than it
    expect(netOwed({ openMinor: 5_000_00n, commissionMinor: 800_00n, commissionWrittenMinor: 0n })).toEqual({ netMinor: 4_200_00n, creditMinor: 800_00n });
  });

  it('credits nothing once the commission is written off, and no more than is open', () => {
    expect(netOwed({ openMinor: 0n, commissionMinor: 800_00n, commissionWrittenMinor: 800_00n })).toEqual({ netMinor: 0n, creditMinor: 0n });
    // A write-off by hand took part of the item: the credit shrinks to what is left
    expect(netOwed({ openMinor: 300_00n, commissionMinor: 800_00n, commissionWrittenMinor: 0n })).toEqual({ netMinor: 0n, creditMinor: 300_00n });
    // Anyone but an agency
    expect(netOwed({ openMinor: 1_130_00n, commissionMinor: 0n, commissionWrittenMinor: 0n })).toEqual({ netMinor: 1_130_00n, creditMinor: 0n });
  });
});
