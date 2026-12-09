/**
 * The calendar date (AD, `YYYY-MM-DD`) at `instant` in an IANA time zone. Used only to seed a new
 * property's first business date; after that the business date advances through night audit.
 */
export function dateInTimeZone(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    return Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

const AD_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toDayNumber(date: string): number {
  if (!AD_DATE.test(date)) {
    throw new RangeError(`Not an AD date (YYYY-MM-DD): ${date}`);
  }
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Not a valid AD date: ${date}`);
  }
  return time / 86_400_000;
}

/** `YYYY-MM-DD` plus `days` (may be negative). Calendar arithmetic, no time zone involved. */
export function addDays(date: string, days: number): string {
  return new Date((toDayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (`to - from`; negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}
