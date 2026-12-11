/**
 * Section heading scale. Latin display type is tracked in slightly; Devanagari keeps its own spacing and
 * gets the taller line its vowel signs need.
 */
export const sectionHeading = `
  text-3xl font-semibold tracking-[-0.025em] text-balance
  sm:text-4xl
  [&:lang(ne)]:leading-snug [&:lang(ne)]:tracking-normal
`;

/** Day arithmetic on ISO dates, in UTC so no timezone shifts the day. */
export function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10);
}
