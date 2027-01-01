import { daysBetween } from '@/utils/BusinessDate';

// Aging (Units 11.3, 15.1): what a company account owes the hotel, or the hotel owes a vendor, by how old each
// open item is on a date. An item's age counts from its date (the day a window was billed to the account, or
// a vendor's bill date), the way a statement reads it. Pure, for the queries, statements and aging reports.

export type AgingBucket = 'days_0_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus';
export type Aging = Record<AgingBucket, bigint> & { total: bigint };

/** The bucket of an item billed on `date`, as of `asOf`. */
function bucketOf(date: string, asOf: string): AgingBucket {
  const age = daysBetween(date, asOf);
  return age <= 30 ? 'days_0_30' : age <= 60 ? 'days_31_60' : age <= 90 ? 'days_61_90' : 'days_90_plus';
}

/** Open amounts summed by bucket; items with nothing open count for nothing. */
export function agingOf(items: ReadonlyArray<{ businessDate: string; openMinor: bigint }>, asOf: string): Aging {
  const aging: Aging = { days_0_30: 0n, days_31_60: 0n, days_61_90: 0n, days_90_plus: 0n, total: 0n };
  for (const item of items) {
    if (item.openMinor === 0n) {
      continue;
    }
    aging[bucketOf(item.businessDate, asOf)] += item.openMinor;
    aging.total += item.openMinor;
  }
  return aging;
}

/**
 * Splits a payment over open items, oldest first (FIFO): each item takes what it still owes until the
 * payment runs out. Returns only items that take something. The caller refuses a payment above Σ open.
 */
export function allocateOldestFirst<T extends { id: string; openMinor: bigint }>(items: readonly T[], amountMinor: bigint): Array<{ itemId: string; amountMinor: bigint }> {
  const out: Array<{ itemId: string; amountMinor: bigint }> = [];
  let left = amountMinor;
  for (const item of items) {
    if (left === 0n) {
      break;
    }
    if (item.openMinor <= 0n) {
      continue;
    }
    const take = item.openMinor < left ? item.openMinor : left;
    out.push({ itemId: item.id, amountMinor: take });
    left -= take;
  }
  return out;
}
