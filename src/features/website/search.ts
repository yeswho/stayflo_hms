import type { SiteSearchValues } from './components/SiteAvailability';
import type { AvailabilitySearch } from '@/features/rates';
import { AvailabilitySearchInput } from '@/features/rates';
import { addDays } from '@/utils/BusinessDate';
import 'server-only';

// The website's search parameters (Unit 10.2): what the form shows again, and the search to run when one was
// asked for. Shared by the public page and the editor's preview of it.

type Params = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `submitted` once the form was sent (an `arrival` in the query); `search` is null when what was sent is not a
 * valid stay (departure not after arrival, over 30 nights, guests out of range). Tonight for two by default.
 */
export function readSiteSearch(params: Params, minDate: string): { values: SiteSearchValues; search: AvailabilitySearch | null; submitted: boolean } {
  const arrival = one(params.arrival);
  const departure = one(params.departure);
  const adults = one(params.adults);
  const children = one(params.children);
  const submitted = arrival !== undefined;
  const parsed = AvailabilitySearchInput.safeParse({ arrival, departure, adults: adults ?? 2, children: children ?? 0 });
  const values: SiteSearchValues = {
    arrival: arrival && DATE.test(arrival) ? arrival : minDate,
    departure: departure && DATE.test(departure) ? departure : addDays(arrival && DATE.test(arrival) ? arrival : minDate, 1),
    adults: parsed.success ? parsed.data.adults : 2,
    children: parsed.success ? parsed.data.children : 0,
  };
  return { values, search: submitted && parsed.success ? parsed.data : null, submitted };
}
