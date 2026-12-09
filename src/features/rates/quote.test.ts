import type { Restrictions } from './model';
import type { QuoteRequest, StoredPrice } from './quote';
import { describe, expect, it, vi } from 'vitest';
import { extraGuests, quote } from './quote';

const tax = vi.hoisted(() => ({ lines: undefined as undefined | ((amount: bigint) => { code: string; amountMinor: bigint }[]) }));
vi.mock('@/features/accounting', () => ({
  computeTaxes: (charge: { amountMinor: bigint }) =>
    (tax.lines?.(charge.amountMinor) ?? []).map(line => ({ name: line.code, rateBps: null, baseMinor: charge.amountMinor, ...line })),
}));

const none: Restrictions = { minLos: null, maxLos: null, cta: false, ctd: false, stopSell: false };
const price = (amount: bigint, extraAdult = 0n, extraChild = 0n): StoredPrice => ({ amountMinor: amount, extraAdultMinor: extraAdult, extraChildMinor: extraChild });

/** Mon 7 – Thu 10 Dec 2026 priced at NPR 10,000 (extra adult 1,500, extra child 800). */
const request = (extra: Partial<QuoteRequest> = {}): QuoteRequest => ({
  arrival: '2026-12-07',
  departure: '2026-12-09',
  occupancy: { adults: 2, children: 0 },
  roomType: { baseOccupancy: 2, maxOccupancy: 4, maxAdults: 3, maxChildren: 2 },
  plan: { derivation: { kind: 'none' }, taxInclusive: false },
  currency: 'NPR',
  prices: Object.fromEntries(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10'].map(night => [night, price(10_000_00n, 1_500_00n, 800_00n)])),
  restrictions: {},
  ...extra,
});
const problems = (result: ReturnType<typeof quote>) => (result.ok ? [] : result.problems);

describe('quote: prices', () => {
  it('prices each night of a base plan and totals the stay', () => {
    const result = quote(request());

    expect(result).toMatchObject({ ok: true, subtotalMinor: 20_000_00n, totalMinor: 20_000_00n, taxes: [] });
    expect(result.ok && result.nights.map(n => n.night)).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('PRD FR-4.5: BAR at 10,000 and "Corporate −10%" quotes 9,000 for each of 2 nights', () => {
    const result = quote(request({ plan: { derivation: { kind: 'percent', bps: -1000 }, taxInclusive: false } }));

    expect(result.ok && result.nights.map(n => n.totalMinor)).toEqual([9_000_00n, 9_000_00n]);
  });

  it('follows the parent by a fixed amount, and can\'t sell a night the derivation prices at 0 or below', () => {
    expect(quote(request({ plan: { derivation: { kind: 'amount', minor: -500_00n }, taxInclusive: false } })))
      .toMatchObject({ ok: true, subtotalMinor: 19_000_00n });
    expect(problems(quote(request({ plan: { derivation: { kind: 'amount', minor: -10_000_00n }, taxInclusive: false } }))))
      .toEqual([{ reason: 'no_price', night: '2026-12-07' }, { reason: 'no_price', night: '2026-12-08' }]);
  });

  it('charges guests beyond the base occupancy, adults first, without adjusting extras by the derivation', () => {
    expect(extraGuests({ adults: 1, children: 2 }, 2)).toEqual({ extraAdults: 0, extraChildren: 1 });
    expect(extraGuests({ adults: 3, children: 1 }, 2)).toEqual({ extraAdults: 1, extraChildren: 1 });

    const result = quote(request({ occupancy: { adults: 3, children: 1 }, plan: { derivation: { kind: 'percent', bps: -1000 }, taxInclusive: false } }));

    expect(result.ok && result.nights[0]).toEqual({ night: '2026-12-07', roomMinor: 9_000_00n, extrasMinor: 2_300_00n, totalMinor: 11_300_00n });
  });

  it('refuses a night without a price, naming it', () => {
    const prices = { ...request().prices, '2026-12-08': undefined };

    expect(problems(quote(request({ prices })))).toEqual([{ reason: 'no_price', night: '2026-12-08' }]);
  });
});

describe('quote: restrictions', () => {
  const restricted = (date: string, r: Partial<Restrictions>, extra: Partial<QuoteRequest> = {}) =>
    problems(quote(request({ restrictions: { [date]: [{ ...none, ...r }] }, ...extra })));

  it('PRD FR-4.5: min LOS 2 on the arrival night restricts a 1-night stay, with the reason', () => {
    expect(restricted('2026-12-07', { minLos: 2 }, { departure: '2026-12-08' })).toEqual([{ reason: 'min_los', value: 2, night: '2026-12-07' }]);
    expect(restricted('2026-12-07', { minLos: 2 })).toEqual([]);
  });

  it('reads min and max LOS on the arrival night only', () => {
    expect(restricted('2026-12-08', { minLos: 5 })).toEqual([]);
    expect(restricted('2026-12-07', { maxLos: 1 })).toEqual([{ reason: 'max_los', value: 1, night: '2026-12-07' }]);
  });

  it('applies closed to arrival on the arrival night only', () => {
    expect(restricted('2026-12-07', { cta: true })).toEqual([{ reason: 'cta', night: '2026-12-07' }]);
    expect(restricted('2026-12-08', { cta: true })).toEqual([]);
  });

  it('applies closed to departure on the departure day only, which is not a stay night', () => {
    expect(restricted('2026-12-09', { ctd: true })).toEqual([{ reason: 'ctd', night: '2026-12-09' }]);
    expect(restricted('2026-12-08', { ctd: true })).toEqual([]);
  });

  it('applies stop-sell on any night of the stay, but not the departure day', () => {
    expect(restricted('2026-12-08', { stopSell: true })).toEqual([{ reason: 'stop_sell', night: '2026-12-08' }]);
    expect(restricted('2026-12-09', { stopSell: true })).toEqual([]);
  });

  it('merges several rows for one night, the strictest winning', () => {
    const result = quote(request({ restrictions: { '2026-12-07': [{ ...none, minLos: 1 }, { ...none, minLos: 3 }] } }));

    expect(problems(result)).toEqual([{ reason: 'min_los', value: 3, night: '2026-12-07' }]);
  });

  it('reports every problem at once', () => {
    const result = quote(request({
      occupancy: { adults: 4, children: 1 },
      restrictions: { '2026-12-07': [{ ...none, minLos: 3, cta: true }], '2026-12-08': [{ ...none, stopSell: true }] },
    }));

    expect(problems(result).map(p => p.reason)).toEqual(['occupancy', 'occupancy', 'min_los', 'cta', 'stop_sell']);
    expect(problems(result)[0]).toEqual({ reason: 'occupancy', limit: 'max_occupancy', value: 4 });
  });
});

describe('quote: taxes', () => {
  it('adds exclusive taxes computed per night and summed by code; leaves inclusive totals unchanged', () => {
    tax.lines = amount => [{ code: 'SC', amountMinor: amount / 10n }, { code: 'VAT', amountMinor: 1_430_00n }];

    const exclusive = quote(request());

    expect(exclusive).toMatchObject({ ok: true, subtotalMinor: 20_000_00n, totalMinor: 20_000_00n + 2_000_00n + 2_860_00n });
    expect(exclusive.ok && exclusive.taxes.map(line => [line.code, line.amountMinor, line.baseMinor])).toEqual([
      ['SC', 2_000_00n, 20_000_00n],
      ['VAT', 2_860_00n, 20_000_00n],
    ]);

    expect(quote(request({ plan: { derivation: { kind: 'none' }, taxInclusive: true } }))).toMatchObject({ ok: true, totalMinor: 20_000_00n });

    tax.lines = undefined;
  });
});
