import { divRoundHalfUp, minorDigits, percentOf } from '@/utils/money';

// Bill arithmetic (Unit 15.1, FR-28.1). Pure, so the bill form shows the same figures the service saves:
// a line's amount from its quantity and price, the VAT a line is checked against, TDS on a payment, and the
// journal lines of a bill. Quantities are thousandths (2.5 kg is 2500); money is minor units.

/** A quantity as thousandths: `2.5` → 2500n. Refuses more than 3 decimals. */
export function toMilli(quantity: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(quantity.trim());
  if (!match) {
    throw new Error(`Not a quantity: ${quantity}`);
  }
  return BigInt(match[1]!) * 1000n + BigInt((match[2] ?? '').padEnd(3, '0'));
}

/** Thousandths as a short decimal: 2500n → `2.5`, 3000n → `3`. */
export function fromMilli(milli: bigint): string {
  const whole = milli / 1000n;
  const part = (milli % 1000n).toString().padStart(3, '0').replace(/0+$/, '');
  return part ? `${whole}.${part}` : whole.toString();
}

/** A line's amount before VAT: quantity × unit price, rounded half up to the minor unit. */
export function lineAmount(quantityMilli: bigint, unitPriceMinor: bigint): bigint {
  return divRoundHalfUp(quantityMilli * unitPriceMinor, 1000n);
}

/** The VAT a line would carry at the market's purchase rate, rounded half up. */
export function suggestedVat(amountMinor: bigint, vatBps: number): bigint {
  return percentOf(amountMinor, vatBps);
}

/**
 * The VAT inside a total that includes it (a quick expense's receipt): the total less the amount before VAT,
 * that amount rounded half up, so the VAT and the rest always add up to the total.
 */
export function vatIncluded(totalMinor: bigint, vatBps: number): bigint {
  const base = 10_000n + BigInt(vatBps);
  const net = (totalMinor * 10_000n * 2n + base) / (base * 2n);
  return totalMinor - net;
}

/** One unit of the currency in minor units (NPR 1 = 100 paisa): how far a line's VAT may differ. */
function vatTolerance(currency: string): bigint {
  return 10n ** BigInt(minorDigits(currency));
}

/**
 * Why a line's VAT can't be saved, or null if it can. A vendor who isn't VAT registered charges none; where
 * the market has a purchase rate, the VAT is within one unit of currency of it (paper bills round their own
 * way); elsewhere it is at most the line's amount.
 */
export function vatProblem(line: { amountMinor: bigint; vatMinor: bigint }, options: { vatRegistered: boolean; vatBps: number | null; currency: string }): 'not_registered' | 'off_rate' | 'over_amount' | null {
  // No VAT is always possible: a registered vendor sells VAT-exempt goods too (vegetables in Nepal)
  if (line.vatMinor === 0n) {
    return null;
  }
  if (!options.vatRegistered) {
    return 'not_registered';
  }
  if (options.vatBps === null) {
    return line.vatMinor <= line.amountMinor ? null : 'over_amount';
  }
  const gap = line.vatMinor - suggestedVat(line.amountMinor, options.vatBps);
  return (gap < 0n ? -gap : gap) <= vatTolerance(options.currency) ? null : 'off_rate';
}

/** TDS withheld on a base at a rate in basis points, rounded half up. */
export function tdsOf(baseMinor: bigint, rateBps: number): bigint {
  return percentOf(baseMinor, rateBps);
}

export type JournalDraft = { accountId: string; debitMinor: bigint; creditMinor: bigint };

/**
 * A bill's journal: Dr each account its lines' amounts (summed per account, in first-seen order), Dr Input
 * VAT the VAT, Cr Accounts payable the total. Balanced by construction.
 */
export function billJournal(lines: ReadonlyArray<{ accountId: string; amountMinor: bigint; vatMinor: bigint }>, accounts: { inputTax: string; payable: string }): JournalDraft[] {
  const byAccount = new Map<string, bigint>();
  let vat = 0n;
  for (const line of lines) {
    byAccount.set(line.accountId, (byAccount.get(line.accountId) ?? 0n) + line.amountMinor);
    vat += line.vatMinor;
  }
  const total = [...byAccount.values()].reduce((sum, v) => sum + v, 0n) + vat;
  return [
    ...[...byAccount].map(([accountId, debitMinor]) => ({ accountId, debitMinor, creditMinor: 0n })),
    ...(vat > 0n ? [{ accountId: accounts.inputTax, debitMinor: vat, creditMinor: 0n }] : []),
    { accountId: accounts.payable, debitMinor: 0n, creditMinor: total },
  ];
}

/** The entry that reverses another: each line's debit and credit swapped. */
export function reversed(lines: readonly JournalDraft[]): JournalDraft[] {
  return lines.map(line => ({ accountId: line.accountId, debitMinor: line.creditMinor, creditMinor: line.debitMinor }));
}
