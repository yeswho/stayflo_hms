import { toDevanagariDigits } from './nepali-date';

// Money (ADR-009, CLAUDE.md rule 5): `bigint` minor units with a currency code; percentages are integer
// basis points (1300 = 13%). No floats anywhere: amounts enter as decimal strings and leave through Intl.

const digitsCache = new Map<string, number>();

/** Decimal places of a currency's minor unit (NPR 2, JPY 0, KWD 3), from Intl. */
export function minorDigits(currency: string): number {
  let digits = digitsCache.get(currency);
  if (digits === undefined) {
    digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    digitsCache.set(currency, digits);
  }
  return digits;
}

const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Parses a decimal string (`"1234.5"`, `"-0.75"`) into minor units, exactly.
 * Throws RangeError for anything else, including more decimals than the currency has.
 */
export function toMinor(amount: string, currency: string): bigint {
  const match = DECIMAL.exec(amount.trim());
  if (!match) {
    throw new RangeError(`Not a decimal amount: ${amount}`);
  }
  const [, sign, whole, fraction = ''] = match;
  const digits = minorDigits(currency);
  if (fraction.length > digits) {
    throw new RangeError(`${currency} has ${digits} decimal places: ${amount}`);
  }
  const minor = BigInt(whole! + fraction.padEnd(digits, '0'));
  return sign ? -minor : minor;
}

/** Minor units → exact decimal string (`123450n, 'NPR'` → `"1234.50"`). */
export function toDecimalString(minor: bigint, currency: string): string {
  const digits = minorDigits(currency);
  const negative = minor < 0n;
  const text = (negative ? -minor : minor).toString().padStart(digits + 1, '0');
  const whole = digits > 0 ? text.slice(0, -digits) : text;
  const fraction = digits > 0 ? `.${text.slice(-digits)}` : '';
  return `${negative ? '-' : ''}${whole}${fraction}`;
}

/**
 * Converts an amount at an exchange rate (`rate` units of `to` per one unit of `from`, a decimal string of
 * up to 6 places), rounded half away from zero to `to`'s minor unit. Integer arithmetic only:
 * `convertAt(100_00n, 'USD', '133.25', 'NPR')` → `13_325_00n`.
 */
export function convertAt(minor: bigint, from: string, rate: string, to: string): bigint {
  const match = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(rate.trim());
  if (!match) {
    throw new RangeError(`Not an exchange rate: ${rate}`);
  }
  const scaled = BigInt(match[1]! + (match[2] ?? '').padEnd(6, '0'));
  const shift = minorDigits(to) - minorDigits(from);
  const numerator = minor * scaled * 10n ** BigInt(Math.max(shift, 0));
  const denominator = 1_000_000n * 10n ** BigInt(Math.max(-shift, 0));
  return divRoundHalfUp(numerator, denominator);
}

/**
 * Integer division rounding half away from zero ("half-up" on magnitudes). Symmetric, so the tax on a
 * reversal is exactly the negative of the tax on the original charge.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new RangeError('Division by zero');
  }
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = (2n * n + d) / (2n * d);
  return negative ? -quotient : quotient;
}

function toBps(bps: bigint | number): bigint {
  if (typeof bps === 'number' && !Number.isSafeInteger(bps)) {
    throw new RangeError(`Basis points must be an integer: ${bps}`);
  }
  return BigInt(bps);
}

/** `bps` basis points of an amount, rounded half-up: `percentOf(1_000_00n, 1300)` → `13_000n` (13% of NPR 1,000). */
export function percentOf(amountMinor: bigint, bps: bigint | number): bigint {
  return divRoundHalfUp(amountMinor * toBps(bps), 10_000n);
}

/**
 * Splits `total` in proportion to non-negative integer `weights`, without losing or creating a paisa:
 * the parts always sum to `total`. Remainders go to the largest fractional shares, earlier parts first
 * on ties. A negative total is split like its absolute value, then negated.
 */
export function allocate(total: bigint, weights: readonly (bigint | number)[]): bigint[] {
  const w = weights.map(toBps);
  if (w.length === 0 || w.some(x => x < 0n)) {
    throw new RangeError('allocate() needs at least one weight, and weights must not be negative');
  }
  const sum = w.reduce((a, b) => a + b, 0n);
  if (sum === 0n) {
    throw new RangeError('allocate() weights must not all be zero');
  }
  if (total < 0n) {
    return allocate(-total, w).map(part => -part);
  }

  const parts = w.map(x => (total * x) / sum);
  let left = total - parts.reduce((a, b) => a + b, 0n);
  const byRemainder = w
    .map((x, index) => ({ index, remainder: (total * x) % sum }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  for (const { index } of byRemainder) {
    if (left === 0n) {
      break;
    }
    parts[index]! += 1n;
    left -= 1n;
  }
  return parts;
}

/** Currencies grouped in lakh and crore (`1,00,00,000`); every other one in thousands (`10,000,000`). */
const LAKH_CURRENCIES = new Set(['NPR', 'INR', 'BDT', 'PKR']);

/** Groups the integer part: South Asian style for those currencies, `10000000` → `1,00,00,000`, else by thousands. */
function groupDigits(whole: string, currency: string): string {
  if (whole.length <= 3) {
    return whole;
  }
  if (!LAKH_CURRENCIES.has(currency)) {
    return whole.replace(/\B(?=(?:\d{3})+$)/g, ',');
  }
  return `${whole.slice(0, -3).replace(/\B(?=(?:\d{2})+$)/g, ',')},${whole.slice(-3)}`;
}

/** The sign before an amount: `₹` for rupees in India, `रु.` for Nepali rupees in Nepali, else the code and a space. */
function currencyPrefix(currency: string, locale: 'en' | 'ne'): string {
  if (currency === 'INR') {
    return '₹';
  }
  return `${locale === 'ne' && currency === 'NPR' ? 'रु.' : currency} `;
}

/**
 * Formats for display (PRD FR-18.2): `formatMoney(1_00_000_00n, 'NPR')` → `NPR 1,00,000.00`, in Nepali
 * `रु. १,००,०००.००`; `₹1,00,000.00` for INR; `USD 100,000.00` in thousands for other currencies.
 * Deliberately not Intl: browsers without Nepali locale data fall back to Western grouping, and the
 * server, the browser and printed invoices must agree.
 */
export function formatMoney(minor: bigint, currency: string, locale: 'en' | 'ne' = 'en', options: { symbol?: boolean } = {}): string {
  const [whole, fraction] = toDecimalString(minor < 0n ? -minor : minor, currency).split('.');
  // Without the symbol for columns whose header names the currency (the trial balance)
  const symbol = options.symbol === false ? '' : currencyPrefix(currency, locale);
  const text = `${minor < 0n ? '-' : ''}${symbol}${groupDigits(whole!, currency)}${fraction === undefined ? '' : `.${fraction}`}`;
  return locale === 'ne' ? toDevanagariDigits(text) : text;
}

/** `"-12.5"` → `-1250` basis points: a signed percentage with at most two decimals. */
export function percentToBps(percent: string): number {
  const match = /^([-+])?(\d{1,3})(?:\.(\d{1,2}))?$/.exec(percent.trim());
  if (!match) {
    throw new RangeError(`Not a percentage: ${percent}`);
  }
  const bps = Number.parseInt(match[2]!, 10) * 100 + Number.parseInt((match[3] ?? '').padEnd(2, '0'), 10);
  return match[1] === '-' ? -bps : bps;
}

/** `-1250` → `"-12.5"`. */
export function bpsToPercent(bps: number): string {
  const sign = bps < 0 ? '-' : '';
  const abs = Math.abs(bps);
  const fraction = String(abs % 100).padStart(2, '0').replace(/0+$/, '');
  return `${sign}${Math.trunc(abs / 100)}${fraction ? `.${fraction}` : ''}`;
}
