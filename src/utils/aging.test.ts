import { describe, expect, it } from 'vitest';
import { agingOf, allocateOldestFirst } from '@/utils/aging';

describe('city ledger aging (Unit 11.3)', () => {
  it('buckets open amounts by days since billing, edges inclusive, skipping settled items', () => {
    const items = [
      { businessDate: '2026-12-29', openMinor: 1n }, // 0 days
      { businessDate: '2026-11-29', openMinor: 10n }, // 30
      { businessDate: '2026-11-28', openMinor: 100n }, // 31
      { businessDate: '2026-10-30', openMinor: 1_000n }, // 60
      { businessDate: '2026-09-30', openMinor: 10_000n }, // 90
      { businessDate: '2026-09-29', openMinor: 100_000n }, // 91
      { businessDate: '2026-01-01', openMinor: 0n },
    ];

    expect(agingOf(items, '2026-12-29')).toEqual({ days_0_30: 11n, days_31_60: 1_100n, days_61_90: 10_000n, days_90_plus: 100_000n, total: 111_111n });
  });

  it('pays the oldest items first and stops when the payment runs out', () => {
    const items = [{ id: 'a', openMinor: 0n }, { id: 'b', openMinor: 1_130_00n }, { id: 'c', openMinor: 2_260_00n }, { id: 'd', openMinor: 500_00n }];

    expect(allocateOldestFirst(items, 2_000_00n)).toEqual([{ itemId: 'b', amountMinor: 1_130_00n }, { itemId: 'c', amountMinor: 870_00n }]);
    expect(allocateOldestFirst(items, 0n)).toEqual([]);
  });
});
