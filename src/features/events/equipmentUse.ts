// How many of a shared item are in use at once (Unit 15.6, FR-28.6). No server imports: the event form shows
// what is free with the same arithmetic the service refuses with.

type Use = { startsAt: Date; endsAt: Date; quantity: number };

/**
 * The most of an item in use at one moment during `session` (counted in), given other bookings. Uses only
 * change when a booking starts, so the peak is at the session's start or at the start of a booking that
 * begins during it. Times are `[start, end)`: one ending as another starts doesn't overlap it.
 */
export function peakUse(session: Use, others: Use[]): number {
  const overlapping = others.filter(o => o.startsAt < session.endsAt && session.startsAt < o.endsAt);
  const points = [session.startsAt, ...overlapping.filter(o => o.startsAt > session.startsAt).map(o => o.startsAt)];
  let peak = 0;
  for (const at of points) {
    const use = session.quantity + overlapping.filter(o => o.startsAt <= at && at < o.endsAt).reduce((sum, o) => sum + o.quantity, 0);
    peak = Math.max(peak, use);
  }
  return peak;
}
