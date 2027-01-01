import { divRoundHalfUp } from '@/utils/money';

// Quantities of stock and of bill lines (Units 15.1, 15.4): bigint thousandths of a unit, so 2.5 kg is 2500.
// Never floats (rule 5).

/** A quantity as thousandths: `2.5` → 2500n. Refuses more than 3 decimals. */
export function toMilli(quantity: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(quantity.trim());
  if (!match) {
    throw new Error(`Not a quantity: ${quantity}`);
  }
  return BigInt(match[1]!) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0'));
}

/** Thousandths as a short decimal: 2500n → `2.5`, 3000n → `3`, -500n → `-0.5`. */
export function fromMilli(milli: bigint): string {
  const size = milli < 0n ? -milli : milli;
  const whole = size / 1000n;
  const part = (size % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return `${milli < 0n ? '-' : ''}${part ? `${whole}.${part}` : whole}`;
}

/** A line's amount before VAT: quantity × unit price, rounded half up to the minor unit. */
export function lineAmount(quantityMilli: bigint, unitPriceMinor: bigint): bigint {
  return divRoundHalfUp(quantityMilli * unitPriceMinor, 1000n);
}

/**
 * The value leaving with `quantity` of a balance at moving average cost (ADR-043): its share of the value,
 * rounded half up, and all of it with the last unit, so value reaches zero with quantity.
 */
export function valueOut(balance: { quantityMilli: bigint; valueMinor: bigint }, quantityMilli: bigint): bigint {
  if (quantityMilli <= 0n || quantityMilli > balance.quantityMilli) {
    throw new Error(`Can't take ${quantityMilli} of ${balance.quantityMilli}`);
  }
  return quantityMilli === balance.quantityMilli ? balance.valueMinor : divRoundHalfUp(balance.valueMinor * quantityMilli, balance.quantityMilli);
}

/** A balance's average cost of one unit in minor units, rounded half up; null when it holds nothing. */
export function averageCost(balance: { quantityMilli: bigint; valueMinor: bigint }): bigint | null {
  return balance.quantityMilli === 0n ? null : divRoundHalfUp(balance.valueMinor * 1000n, balance.quantityMilli);
}
