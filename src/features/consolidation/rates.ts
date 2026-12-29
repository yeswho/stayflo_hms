import { divRoundHalfUp, minorDigits } from '@/utils/money';

// Exchange-rate arithmetic for group consolidation (Unit 11.4, ADR-036). Pure and exact: a stored rate is an
// integer scaled by 10⁸ (`numeric(18,8)`), a rate in use is a fraction of two bigints, so an inverse or a
// cross rate loses nothing until the one rounding of the converted amount (half away from zero).

const SCALE = 100_000_000n;
const RATE = /^(\d{1,10})(?:\.(\d{1,8}))?$/;

/** A rate as a fraction: one unit of the source currency is `num / den` units of the target. */
export type Rate = { num: bigint; den: bigint };

/** Rates by pair, `INR>NPR` → scaled by 10⁸ (one day's, or a period's averages). */
export type RateTable = ReadonlyMap<string, bigint>;

export const pairKey = (base: string, quote: string) => `${base}>${quote}`;

/** A decimal rate (`"1.60075"`, or the database's `"1.60075000"`) scaled by 10⁸. Throws on anything else. */
export function parseRate(text: string): bigint {
  const match = RATE.exec(text.trim());
  if (!match) {
    throw new RangeError(`Not an exchange rate: ${text}`);
  }
  const scaled = BigInt(match[1]! + (match[2] ?? '').padEnd(8, '0'));
  if (scaled === 0n) {
    throw new RangeError('An exchange rate must be more than 0');
  }
  return scaled;
}

/** A scaled rate as the shortest exact decimal: `160075000n` → `"1.60075"`. */
export function formatScaled(scaled: bigint): string {
  const whole = scaled / SCALE;
  const fraction = (scaled % SCALE).toString().padStart(8, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** A rate in use, rounded to six decimals for display: `{ num: 1, den: 3 }` → `"0.333333"`. */
export function rateText(rate: Rate): string {
  const micro = divRoundHalfUp(rate.num * 1_000_000n, rate.den);
  return `${micro / 1_000_000n}.${(micro % 1_000_000n).toString().padStart(6, '0')}`;
}

const direct = (scaled: bigint): Rate => ({ num: scaled, den: SCALE });
const inverse = (scaled: bigint): Rate => ({ num: SCALE, den: scaled });

/** One leg: the pair as stored, or the other direction of it. */
function leg(table: RateTable, from: string, to: string): Rate | null {
  const there = table.get(pairKey(from, to));
  if (there !== undefined) {
    return direct(there);
  }
  const back = table.get(pairKey(to, from));
  return back === undefined ? null : inverse(back);
}

/**
 * How much `to` one `from` is worth: 1 for the same currency, else the pair either way round, else a
 * cross through one currency both have a rate with (NRB quotes everything against NPR). Null: no rate.
 */
export function resolveRate(table: RateTable, from: string, to: string): Rate | null {
  if (from === to) {
    return { num: 1n, den: 1n };
  }
  const one = leg(table, from, to);
  if (one) {
    return one;
  }
  const pivots = new Set([...table.keys()].flatMap(key => key.split('>')));
  for (const pivot of [...pivots].sort()) {
    if (pivot === from || pivot === to) {
      continue;
    }
    const first = leg(table, from, pivot);
    const second = first && leg(table, pivot, to);
    if (first && second) {
      return { num: first.num * second.num, den: first.den * second.den };
    }
  }
  return null;
}

/** `minor` of `from` in `to`'s minor units at `rate`, rounded once, half away from zero. */
export function convertMinor(minor: bigint, from: string, to: string, rate: Rate): bigint {
  const shift = minorDigits(to) - minorDigits(from);
  const up = 10n ** BigInt(Math.max(shift, 0));
  const down = 10n ** BigInt(Math.max(-shift, 0));
  return divRoundHalfUp(minor * rate.num * up, rate.den * down);
}

/** The mean of scaled rates (a period's average of daily rates), rounded to 10⁻⁸. */
export function averageScaled(rates: readonly bigint[]): bigint {
  if (rates.length === 0) {
    throw new RangeError('No rates to average');
  }
  return divRoundHalfUp(rates.reduce((sum, r) => sum + r, 0n), BigInt(rates.length));
}

/**
 * Nepal Rastra Bank's quote as NPR per one unit, scaled: the mid of buy and sell over its unit (INR is
 * quoted per 100, JPY per 10). `('160.00', '160.15', 100)` → `160075000n` (1.60075).
 */
export function nrbMid(buy: string, sell: string, unit: number): bigint {
  if (!Number.isInteger(unit) || unit <= 0) {
    throw new RangeError(`Not a quote unit: ${unit}`);
  }
  return divRoundHalfUp(parseRate(buy) + parseRate(sell), 2n * BigInt(unit));
}

/** A stored rate: one day's value of a pair, scaled by 10⁸. */
export type RateRow = { rateDate: string; base: string; quote: string; scaled: bigint };

/** The closing rates on `date`: each pair's latest rate on or before it. */
export function tableOn(rows: readonly RateRow[], date: string): Map<string, bigint> {
  const latest = new Map<string, RateRow>();
  for (const row of rows) {
    const key = pairKey(row.base, row.quote);
    const seen = latest.get(key);
    if (row.rateDate <= date && (!seen || row.rateDate > seen.rateDate)) {
      latest.set(key, row);
    }
  }
  return new Map([...latest].map(([key, row]) => [key, row.scaled]));
}

/**
 * A period's average rates: each pair's mean over the days of `from`–`to` that have a rate, or for a pair
 * with none in the period, its closing rate on `to`.
 */
export function averageTable(rows: readonly RateRow[], from: string, to: string): Map<string, bigint> {
  const table = tableOn(rows, to);
  const inPeriod = new Map<string, bigint[]>();
  for (const row of rows) {
    if (row.rateDate >= from && row.rateDate <= to) {
      const key = pairKey(row.base, row.quote);
      inPeriod.set(key, [...(inPeriod.get(key) ?? []), row.scaled]);
    }
  }
  for (const [key, rates] of inPeriod) {
    table.set(key, averageScaled(rates));
  }
  return table;
}
