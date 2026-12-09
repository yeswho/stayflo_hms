import type { ChargeTax, TaxableCharge } from './tax';
import { describe, expect, it } from 'vitest';
import { applicableTaxes, computeTaxes, netOf } from './tax';

const charge = (extra: Partial<TaxableCharge> = {}): TaxableCharge => ({
  amountMinor: 10_000_00n,
  currency: 'NPR',
  nights: 1,
  persons: 2,
  inclusive: false,
  businessDate: '2026-12-07',
  ...extra,
});
const tax = (code: string, extra: Partial<ChargeTax> = {}): ChargeTax => ({
  taxCodeId: `id-${code}`,
  code,
  name: code,
  kind: 'percent',
  rateBps: 0,
  amountMinor: null,
  inclusive: false,
  compoundOrder: 1,
  validFrom: null,
  validTo: null,
  slabMinMinor: null,
  slabMaxMinor: null,
  ...extra,
});
const SC = tax('SC', { name: 'Service charge', rateBps: 1000, compoundOrder: 1 });
const VAT = tax('VAT', { rateBps: 1300, compoundOrder: 2 });
const NEPAL = [VAT, SC];
const amounts = (lines: { code: string; baseMinor: bigint; amountMinor: bigint }[]) => lines.map(l => [l.code, l.baseMinor, l.amountMinor]);

describe('computeTaxes: Nepal service charge and VAT (FR-1.3, FR-12.1)', () => {
  it('room NPR 10,000: service charge 10% = 1,000, then VAT 13% on 11,000 = 1,430', () => {
    const lines = computeTaxes(charge(), NEPAL);

    expect(amounts(lines)).toEqual([['SC', 10_000_00n, 1_000_00n], ['VAT', 11_000_00n, 1_430_00n]]);
    expect(lines.every(l => !l.inclusive)).toBe(true);
    expect(lines[1]).toMatchObject({ taxCodeId: 'id-VAT', name: 'VAT', rateBps: 1300 });
  });

  it('inclusive NPR 12,430 splits back to 10,000 + 1,000 + 1,430 exactly', () => {
    const lines = computeTaxes(charge({ amountMinor: 12_430_00n, inclusive: true }), NEPAL);

    expect(amounts(lines)).toEqual([['SC', 10_000_00n, 1_000_00n], ['VAT', 11_000_00n, 1_430_00n]]);
    expect(netOf({ amountMinor: 12_430_00n }, lines)).toBe(10_000_00n);
  });

  it('an inclusive amount always equals net + its lines to the paisa; each line is exactly its rate on its base', () => {
    const halfUp = (base: bigint, bps: bigint) => (base * bps * 2n + 10_000n) / 20_000n;
    let consistent = 0;
    let total = 0;
    for (let amount = 1n; amount < 2_000_000n; amount += 97n) {
      const lines = computeTaxes(charge({ amountMinor: amount, inclusive: true }), NEPAL);
      const net = netOf({ amountMinor: amount }, lines);

      expect(net + lines[0]!.amountMinor + lines[1]!.amountMinor).toBe(amount);
      expect(lines[0]!.amountMinor).toBe(halfUp(lines[0]!.baseMinor, 1000n));
      expect(lines[1]!.baseMinor).toBe(lines[0]!.baseMinor + lines[0]!.amountMinor);
      expect(lines[1]!.amountMinor).toBe(halfUp(lines[1]!.baseMinor, 1300n));

      // The net absorbs at most 2 paisa when no net rounds consistently
      const drift = net - lines[0]!.baseMinor;

      expect(drift >= -2n && drift <= 2n).toBe(true);

      total++;
      consistent += drift === 0n ? 1 : 0;
    }

    // Most amounts split exactly (net + 1.243 × net leaves gaps for the rest)
    expect(consistent / total).toBeGreaterThan(0.79);
  });

  it('rounds each line half-up in minor units', () => {
    // 10% of 0.05 = 0.005 → 0.01; VAT 13% of 0.06 = 0.0078 → 0.01
    expect(amounts(computeTaxes(charge({ amountMinor: 5n }), NEPAL))).toEqual([['SC', 5n, 1n], ['VAT', 6n, 1n]]);
    // 10% of 0.04 = 0.004 → 0
    expect(amounts(computeTaxes(charge({ amountMinor: 4n }), [SC]))).toEqual([['SC', 4n, 0n]]);
  });

  it('a reversal gets exactly the negated lines', () => {
    for (const amount of [10_000_00n, 12_345n, 5n, 999_99n]) {
      for (const inclusive of [false, true]) {
        const plus = computeTaxes(charge({ amountMinor: amount, inclusive }), NEPAL);
        const minus = computeTaxes(charge({ amountMinor: -amount, inclusive }), NEPAL);

        expect(minus.map(l => l.amountMinor)).toEqual(plus.map(l => -l.amountMinor));
      }
    }
  });
});

describe('computeTaxes: compounding', () => {
  it('taxes of the same order share a base; a later order includes them all', () => {
    const lines = computeTaxes(charge(), [
      tax('A', { rateBps: 500, compoundOrder: 1 }),
      tax('B', { rateBps: 200, compoundOrder: 1 }),
      tax('C', { rateBps: 1000, compoundOrder: 2 }),
    ]);

    expect(amounts(lines)).toEqual([['A', 10_000_00n, 500_00n], ['B', 10_000_00n, 200_00n], ['C', 10_700_00n, 1_070_00n]]);
  });

  it('VAT on a fixed tourism tax when it comes earlier', () => {
    const lines = computeTaxes(charge(), [tax('TT', { kind: 'fixed_per_night', amountMinor: 100_00n, compoundOrder: 1 }), VAT]);

    expect(amounts(lines)).toEqual([['TT', 10_000_00n, 100_00n], ['VAT', 10_100_00n, 1_313_00n]]);
    expect(lines[0]!.rateBps).toBeNull();
  });
});

describe('computeTaxes: fixed taxes', () => {
  it('per night counts the nights', () => {
    expect(computeTaxes(charge({ nights: 3, amountMinor: 30_000_00n }), [tax('CITY', { kind: 'fixed_per_night', amountMinor: 50_00n })])[0]!.amountMinor).toBe(150_00n);
  });

  it('per person counts guests on each night', () => {
    const tourism = tax('TOUR', { kind: 'fixed_per_person', amountMinor: 100_00n });

    expect(computeTaxes(charge({ persons: 3 }), [tourism])[0]!.amountMinor).toBe(300_00n);
    expect(computeTaxes(charge({ persons: 3, nights: 2, amountMinor: 20_000_00n }), [tourism])[0]!.amountMinor).toBe(600_00n);
  });

  it('inclusive fixed and percent taxes back-calculate together', () => {
    // net + 200 (2 persons × 100) + 13% × (net + 200) = 11,500 → net = 9,977.88…
    const lines = computeTaxes(charge({ amountMinor: 11_500_00n, inclusive: true }), [tax('TOUR', { kind: 'fixed_per_person', amountMinor: 100_00n, compoundOrder: 1 }), VAT]);
    const net = netOf({ amountMinor: 11_500_00n }, lines);

    expect(lines[0]!.amountMinor).toBe(200_00n);
    expect(net + 200_00n + lines[1]!.amountMinor).toBe(11_500_00n);
    expect(lines[1]!.amountMinor).toBe(lines[1]!.baseMinor * 1300n / 10_000n + (lines[1]!.baseMinor * 1300n % 10_000n >= 5000n ? 1n : 0n));
  });

  it('refuses inclusive fixed taxes larger than the charge', () => {
    expect(() => computeTaxes(charge({ amountMinor: 100_00n, inclusive: true }), [tax('TOUR', { kind: 'fixed_per_person', amountMinor: 100_00n })])).toThrow(RangeError);
  });
});

describe('computeTaxes: inclusive tax codes on exclusive charges', () => {
  it('splits an always-inclusive tax out of the price and adds the rest on top', () => {
    const lines = computeTaxes(charge({ amountMinor: 11_000_00n }), [{ ...SC, inclusive: true }, VAT]);

    // net 10,000 + SC 1,000 included; VAT 13% on 11,000 added
    expect(amounts(lines)).toEqual([['SC', 10_000_00n, 1_000_00n], ['VAT', 11_000_00n, 1_430_00n]]);
    expect(lines.map(l => l.inclusive)).toEqual([true, false]);
  });
});

describe('computeTaxes: slabs and validity', () => {
  const GST12 = tax('GST12', { rateBps: 1200, slabMaxMinor: 7_500_00n });
  const GST18 = tax('GST18', { rateBps: 1800, slabMinMinor: 7_500_00n });

  it('picks the slab by the price per night, the lower bound included', () => {
    expect(computeTaxes(charge({ amountMinor: 7_499_99n }), [GST12, GST18]).map(l => l.code)).toEqual(['GST12']);
    expect(computeTaxes(charge({ amountMinor: 7_500_00n }), [GST12, GST18]).map(l => l.code)).toEqual(['GST18']);
    // Two nights at 7,000 stay in the lower slab
    expect(computeTaxes(charge({ amountMinor: 14_000_00n, nights: 2 }), [GST12, GST18]).map(l => l.code)).toEqual(['GST12']);
  });

  it('a reversal falls in the same slab as its charge', () => {
    expect(computeTaxes(charge({ amountMinor: -8_000_00n }), [GST12, GST18]).map(l => l.code)).toEqual(['GST18']);
  });

  it('uses only the tax code versions valid on the business date, [from, to)', () => {
    const old = tax('VAT', { taxCodeId: 'vat-13', rateBps: 1300, validTo: '2027-01-01' });
    const next = tax('VAT', { taxCodeId: 'vat-15', rateBps: 1500, validFrom: '2027-01-01' });

    expect(computeTaxes(charge({ businessDate: '2026-12-31' }), [old, next])[0]!.amountMinor).toBe(1_300_00n);
    expect(computeTaxes(charge({ businessDate: '2027-01-01' }), [old, next])[0]!.amountMinor).toBe(1_500_00n);
  });

  it('applies a tax code once even when two rules would match, and returns none without taxes', () => {
    expect(applicableTaxes(charge(), [SC, { ...SC }])).toHaveLength(1);
    expect(computeTaxes(charge(), [])).toEqual([]);
    expect(computeTaxes(charge({ amountMinor: 0n }), NEPAL)).toEqual([]);
  });
});
