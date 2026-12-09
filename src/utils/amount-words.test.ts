import { describe, expect, it } from 'vitest';
import { amountInWords, numberInWords } from './amount-words';

describe('numberInWords (Unit 4.8)', () => {
  it.each([
    [0n, 'zero', 'शून्य'],
    [7n, 'seven', 'सात'],
    [15n, 'fifteen', 'पन्ध्र'],
    [21n, 'twenty-one', 'एक्काइस'],
    [99n, 'ninety-nine', 'उनान्सय'],
    [100n, 'one hundred', 'एक सय'],
    [205n, 'two hundred and five', 'दुई सय पाँच'],
    [1000n, 'one thousand', 'एक हजार'],
    [12_430n, 'twelve thousand four hundred and thirty', 'बाह्र हजार चार सय तीस'],
    [1_00_000n, 'one lakh', 'एक लाख'],
    [12_34_567n, 'twelve lakh thirty-four thousand five hundred and sixty-seven', 'बाह्र लाख चौँतीस हजार पाँच सय सतसट्ठी'],
    [1_00_00_000n, 'one crore', 'एक करोड'],
    [1_00_00_00_000n, 'one hundred crore', 'एक अर्ब'],
    [2_00_00_00_00_000n, 'twenty thousand crore', 'दुई खर्ब'],
  ] as const)('%s', (value, en, ne) => {
    expect(numberInWords(value, 'en')).toBe(en);
    expect(numberInWords(value, 'ne')).toBe(ne);
  });

  it('has a distinct Nepali word for each number below a hundred', () => {
    const words = Array.from({ length: 100 }, (_, n) => numberInWords(BigInt(n), 'ne'));

    expect(new Set(words).size).toBe(100);
  });
});

describe('amountInWords', () => {
  it('names rupees and paisa, and says only', () => {
    expect(amountInWords(12_430_50n, 'NPR', 'en')).toBe('Rupees twelve thousand four hundred and thirty and fifty paisa only');
    expect(amountInWords(12_430_50n, 'NPR', 'ne')).toBe('रुपैयाँ बाह्र हजार चार सय तीस र पचास पैसा मात्र');
    expect(amountInWords(1_00_000_00n, 'NPR', 'en')).toBe('Rupees one lakh only');
    expect(amountInWords(0n, 'NPR', 'en')).toBe('Rupees zero only');
  });

  it('handles credit notes (negative) and other currencies', () => {
    expect(amountInWords(-500_00n, 'NPR', 'en')).toBe('minus Rupees five hundred only');
    expect(amountInWords(12_05n, 'USD', 'en')).toBe('US dollars twelve and five cents only');
    expect(amountInWords(1500n, 'JPY', 'en')).toBe('JPY one thousand five hundred only');
  });
});
