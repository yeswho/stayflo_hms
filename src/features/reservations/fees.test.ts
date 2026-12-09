import { describe, expect, it } from 'vitest';
import { cancellationFee, zonedInstant } from './fees';

const KTM = 'Asia/Kathmandu';
const nights = [{ amountMinor: 10_000_00n }, { amountMinor: 12_000_00n }];
const at = (iso: string) => new Date(iso);
const fee = (policy: Parameters<typeof cancellationFee>[0]['policy'], now: string, kind: 'cancel' | 'no_show' = 'cancel') =>
  cancellationFee({ policy, nights, arrival: '2026-12-10', timeZone: KTM, now: at(now), kind });
const oneDay = (f: object) => ({ type: 'free_until' as const, before: { value: 1, unit: 'days' as const }, fee: f as never });

describe('zonedInstant', () => {
  it('converts a Kathmandu wall clock (+05:45) and a DST zone', () => {
    expect(zonedInstant('2026-12-10', 14, KTM).toISOString()).toBe('2026-12-10T08:15:00.000Z');
    expect(zonedInstant('2026-12-09', 0, KTM).toISOString()).toBe('2026-12-08T18:15:00.000Z');
    expect(zonedInstant('2026-07-01', 14, 'Europe/London').toISOString()).toBe('2026-07-01T13:00:00.000Z');
  });
});

describe('cancellationFee', () => {
  it('is free before a days deadline and charges the fee from it', () => {
    // Arrival 10 Dec, 1 day: free until 9 Dec 00:00 in Kathmandu (8 Dec 18:15 UTC)
    expect(fee(oneDay({ type: 'first_night' }), '2026-12-08T18:14:00Z')).toMatchObject({ feeMinor: 0n, free: true });
    expect(fee(oneDay({ type: 'first_night' }), '2026-12-08T18:15:00Z')).toMatchObject({ feeMinor: 10_000_00n, free: false });
    expect(fee(oneDay({ type: 'full_stay' }), '2026-12-09T10:00:00Z').feeMinor).toBe(22_000_00n);
    expect(fee(oneDay({ type: 'percent', bps: 2_500 }), '2026-12-09T10:00:00Z').feeMinor).toBe(5_500_00n);
    expect(fee(oneDay({ type: 'amount', minor: '300000' }), '2026-12-09T10:00:00Z').feeMinor).toBe(3_000_00n);
    // A fixed fee never exceeds the stay
    expect(fee(oneDay({ type: 'amount', minor: '9900000' }), '2026-12-09T10:00:00Z').feeMinor).toBe(22_000_00n);
  });

  it('counts hours back from check-in time', () => {
    const policy = { type: 'free_until' as const, before: { value: 48, unit: 'hours' as const }, fee: { type: 'first_night' as const } };

    expect(fee(policy, '2026-12-08T08:14:00Z')).toMatchObject({ free: true, freeUntil: at('2026-12-08T08:15:00Z') });
    expect(fee(policy, '2026-12-08T08:15:00Z').free).toBe(false);
  });

  it('charges the whole stay when non-refundable, and a no-show always pays the fee', () => {
    expect(fee({ type: 'non_refundable' }, '2026-11-01T00:00:00Z')).toEqual({ feeMinor: 22_000_00n, freeUntil: null, free: false });
    expect(fee(oneDay({ type: 'first_night' }), '2026-11-01T00:00:00Z', 'no_show')).toMatchObject({ feeMinor: 10_000_00n, free: false });
  });
});
