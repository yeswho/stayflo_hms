import { describe, expect, it } from 'vitest';
import { billJournal, fromMilli, lineAmount, reversed, suggestedVat, tdsOf, toMilli, vatIncluded, vatProblem } from './bills';

// Bill arithmetic (Unit 15.1): quantities in thousandths, amounts rounded half up, VAT checked to one unit
// of currency, TDS, and a bill's balanced journal.

describe('bill arithmetic (Unit 15.1)', () => {
  it('reads and writes quantities as thousandths', () => {
    expect(toMilli('2.5')).toBe(2500n);
    expect(toMilli('0.125')).toBe(125n);
    expect(toMilli('12')).toBe(12_000n);
    expect(() => toMilli('1.2345')).toThrow();
    expect(fromMilli(2500n)).toBe('2.5');
    expect(fromMilli(3000n)).toBe('3');
    expect(fromMilli(125n)).toBe('0.125');
  });

  it('works out a line as quantity × price, rounded half up to the paisa', () => {
    expect(lineAmount(2500n, 400_00n)).toBe(1000_00n);
    // 0.333 kg at 1.50 = 0.4995 → 0.50
    expect(lineAmount(333n, 150n)).toBe(50n);
    expect(lineAmount(1000n, 0n)).toBe(0n);
  });

  it('suggests 13 % VAT and accepts a paper bill within one rupee of it', () => {
    expect(suggestedVat(10_000_00n, 1300)).toBe(1_300_00n);
    // From a total that includes it: 2,260 holds 260 at 13%; the rest rounds half up
    expect(vatIncluded(2_260_00n, 1300)).toBe(260_00n);
    expect(vatIncluded(1_00n, 1300)).toBe(12n);
    expect(vatIncluded(0n, 1300)).toBe(0n);

    const np = { vatRegistered: true, vatBps: 1300, currency: 'NPR' };

    expect(vatProblem({ amountMinor: 10_000_00n, vatMinor: 1_301_00n }, np)).toBeNull();
    expect(vatProblem({ amountMinor: 10_000_00n, vatMinor: 1_298_99n }, np)).toBe('off_rate');
    expect(vatProblem({ amountMinor: 10_000_00n, vatMinor: 100n }, { ...np, vatRegistered: false })).toBe('not_registered');
    expect(vatProblem({ amountMinor: 10_000_00n, vatMinor: 0n }, { ...np, vatRegistered: false })).toBeNull();
    // A registered vendor's VAT-exempt line (vegetables) carries none
    expect(vatProblem({ amountMinor: 10_000_00n, vatMinor: 0n }, np)).toBeNull();
    // Where purchase rates vary (GST), anything up to the line
    expect(vatProblem({ amountMinor: 100_00n, vatMinor: 18_00n }, { vatRegistered: true, vatBps: null, currency: 'INR' })).toBeNull();
    expect(vatProblem({ amountMinor: 100_00n, vatMinor: 101_00n }, { vatRegistered: true, vatBps: null, currency: 'INR' })).toBe('over_amount');
  });

  it('withholds TDS on a base, rounded half up', () => {
    expect(tdsOf(10_000_00n, 150)).toBe(150_00n);
    expect(tdsOf(333n, 150)).toBe(5n);
  });

  it('journals a bill Dr the lines by account and Input VAT, Cr Accounts payable; a reversal swaps the sides', () => {
    const lines = billJournal([
      { accountId: 'food', amountMinor: 700n, vatMinor: 91n },
      { accountId: 'power', amountMinor: 200n, vatMinor: 26n },
      { accountId: 'food', amountMinor: 100n, vatMinor: 13n },
    ], { inputTax: 'vat', payable: 'ap' });

    expect(lines).toEqual([
      { accountId: 'food', debitMinor: 800n, creditMinor: 0n },
      { accountId: 'power', debitMinor: 200n, creditMinor: 0n },
      { accountId: 'vat', debitMinor: 130n, creditMinor: 0n },
      { accountId: 'ap', debitMinor: 0n, creditMinor: 1130n },
    ]);
    expect(billJournal([{ accountId: 'food', amountMinor: 100n, vatMinor: 0n }], { inputTax: 'vat', payable: 'ap' })).toHaveLength(2);
    expect(reversed(lines)[3]).toEqual({ accountId: 'ap', debitMinor: 1130n, creditMinor: 0n });
  });
});
