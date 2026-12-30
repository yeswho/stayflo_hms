/**
 * The calendar date (AD, `YYYY-MM-DD`) at `instant` in an IANA time zone. Used only to seed a new
 * property's first business date; after that the business date advances through night audit.
 */
export function dateInTimeZone(instant: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** The wall-clock time (`HH:MM`, 24-hour) at `instant` in an IANA time zone. */
export function timeInTimeZone(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant);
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

/** UTC offset of `timeZone` at `instant`, in ms (east positive; Kathmandu is +5:45). */
function offsetAt(instant: number, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(instant)).map(p => [p.type, p.value]));
  const local = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!, +parts.second!);
  return local - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant a wall-clock `date` + `time` (`HH:MM` or `HH:MM:SS`) happens in `timeZone`. A time a clock
 * change skips is taken as the same distance past the change; a time it repeats, the first of the two.
 */
export function localInstant(date: string, time: string, timeZone: string): Date {
  const [h = 0, m = 0, s = 0] = time.split(':').map(Number);
  const wall = toDayNumber(date) * 86_400_000 + ((h * 60 + m) * 60 + s) * 1000;
  // Candidates from the offsets either side of a clock change; keep those that really show `wall`
  const first = wall - offsetAt(wall, timeZone);
  const second = wall - offsetAt(first, timeZone);
  const real = [first, second].filter(at => at + offsetAt(at, timeZone) === wall);
  // Repeated time: the earlier; skipped time (none real): the later, i.e. as far past the change
  return new Date(real.length > 0 ? Math.min(...real) : Math.max(first, second));
}
