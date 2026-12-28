import { adToBs, bsToAd, daysInBsMonth } from './nepali-date';

// Fiscal years (PRD FR-18.3, ADR-015). They drive invoice series (`invoice_sequence.fiscal_year`) and reports.

export type FiscalCalendar = 'nepal' | 'gregorian' | 'april';

/** Every fiscal calendar, in the order the property form lists them. */
export const FISCAL_CALENDARS = ['nepal', 'april', 'gregorian'] as const satisfies readonly FiscalCalendar[];

export type FiscalYear = {
  /** `2082/83` (Nepal, BS), `2026-27` (April) or `2026` (Gregorian). Stored as the invoice series key. */
  label: string;
  /** First and last day, AD `YYYY-MM-DD`, inclusive. */
  start: string;
  end: string;
};

const SHRAWAN = 4;
const ASHADH = 3;

/**
 * The fiscal year containing an AD date (a business date, never the wall clock).
 * - Nepal: Shrawan 1 to the last day of Ashadh (mid-July to mid-July), labelled by its BS years.
 * - April: 1 April to 31 March (India and others), labelled `2026-27`.
 * - Gregorian: 1 January to 31 December.
 * Throws RangeError for a Nepal fiscal year that ends outside the BS table (after BS 2090).
 */
export function fiscalYearOf(calendar: FiscalCalendar, date: string): FiscalYear {
  if (calendar !== 'nepal') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RangeError(`Not an AD date (YYYY-MM-DD): ${date}`);
    }
    const year = Number(date.slice(0, 4));
    if (calendar === 'gregorian') {
      return { label: String(year), start: `${year}-01-01`, end: `${year}-12-31` };
    }
    const first = date.slice(5) >= '04-01' ? year : year - 1;
    return { label: `${first}-${String(first + 1).slice(-2)}`, start: `${first}-04-01`, end: `${first + 1}-03-31` };
  }

  const bs = adToBs(date);
  const first = bs.month >= SHRAWAN ? bs.year : bs.year - 1;
  return {
    label: `${first}/${String(first + 1).slice(-2)}`,
    start: bsToAd({ year: first, month: SHRAWAN, day: 1 }),
    end: bsToAd({ year: first + 1, month: ASHADH, day: daysInBsMonth(first + 1, ASHADH) }),
  };
}
