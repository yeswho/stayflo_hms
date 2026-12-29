import { percentOf } from '@/utils/money';

// Agency commission (Unit 12.2, ARCHITECTURE §7.11). An agency is billed the full price of the stays it
// books; each item records what the agency keeps: its commission on the window's room revenue before tax.
// The statement credits it, the agency pays the rest, and the commission is then written off to
// Commissions. Pure arithmetic, so it is tested without a database.

/**
 * The commission on one item: `bps` of the room revenue before tax, rounded half-up, never more than the
 * item itself (a window mostly paid already) and never below zero (rooms refunded).
 */
export function commissionOf(roomRevenueMinor: bigint, bps: number, itemMinor: bigint): bigint {
  if (bps <= 0 || roomRevenueMinor <= 0n || itemMinor <= 0n) {
    return 0n;
  }
  const commission = percentOf(roomRevenueMinor, bps);
  return commission > itemMinor ? itemMinor : commission;
}

/**
 * What an item still asks the agency for: what is open less the commission not yet written off. The
 * commission credited is at most what is open (a write-off by hand may have taken part of it).
 */
export function netOwed(item: { openMinor: bigint; commissionMinor: bigint; commissionWrittenMinor: bigint }): { netMinor: bigint; creditMinor: bigint } {
  const pending = item.commissionMinor - item.commissionWrittenMinor;
  const credit = pending <= 0n ? 0n : pending > item.openMinor ? item.openMinor : pending;
  return { netMinor: item.openMinor - credit, creditMinor: credit };
}
