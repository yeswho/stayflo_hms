import type { CancellationPolicy } from '@/features/rates';
import { addDays } from '@/utils/BusinessDate';
import { percentOf } from '@/utils/money';

// Cancellation and no-show fees (PRD FR-6.4, FR-6.5) from the rate plan's policy. Pure, so the cancel sheet
// shows exactly what the service will charge.

/** The hour of arrival day a stay starts for an `hours` deadline. A property setting later (Unit 3.x). */
const CHECK_IN_HOUR = 14;

/** The UTC instant of a wall-clock time (`date` at `hour`:00) in an IANA time zone. */
export function zonedInstant(date: string, hour: number, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d, hour);
  const offset = (at: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    }).formatToParts(new Date(at)).map(p => [p.type, p.value]));
    return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute)) - at;
  };
  const first = guess - offset(guess);
  // A second pass settles a guess that fell on the other side of a DST change
  return new Date(guess - offset(first));
}

export type FeeQuote = {
  feeMinor: bigint;
  /** Until when cancelling is free; null for a non-refundable plan. */
  freeUntil: Date | null;
  /** The cancellation is inside the free period. */
  free: boolean;
};

/**
 * The fee for cancelling at `now` (`kind: 'cancel'`) or for a no-show (always past any deadline), at the
 * hotel's clock. A `days` deadline is midnight at the start of the day N days before arrival ("1 day" with
 * arrival on the 10th: free until the 9th begins). An `hours` deadline counts back from check-in time.
 */
export function cancellationFee(input: {
  policy: CancellationPolicy;
  nights: { amountMinor: bigint }[];
  arrival: string;
  timeZone: string;
  now: Date;
  kind: 'cancel' | 'no_show';
}): FeeQuote {
  const total = input.nights.reduce((sum, n) => sum + n.amountMinor, 0n);
  const { policy } = input;
  if (policy.type === 'non_refundable') {
    return { feeMinor: total, freeUntil: null, free: false };
  }
  const freeUntil = policy.before.unit === 'days'
    ? zonedInstant(addDays(input.arrival, -policy.before.value), 0, input.timeZone)
    : new Date(zonedInstant(input.arrival, CHECK_IN_HOUR, input.timeZone).getTime() - policy.before.value * 3_600_000);
  if (input.kind === 'cancel' && input.now < freeUntil) {
    return { feeMinor: 0n, freeUntil, free: true };
  }
  const fee = policy.fee;
  const feeMinor = fee.type === 'first_night'
    ? (input.nights[0]?.amountMinor ?? 0n)
    : fee.type === 'full_stay'
      ? total
      : fee.type === 'percent'
        ? percentOf(total, fee.bps)
        : (BigInt(fee.minor) < total ? BigInt(fee.minor) : total);
  return { feeMinor, freeUntil, free: false };
}
