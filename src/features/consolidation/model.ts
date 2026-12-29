import * as z from 'zod';

// Inputs of group consolidation (Unit 11.4). Shared by the actions and the forms.

const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).refine((code) => {
  try {
    // A code Intl knows: its minor digits drive every conversion
    new Intl.NumberFormat('en', { style: 'currency', currency: code }).format(0);
    return true;
  } catch {
    return false;
  }
});

/** The group's reporting currency, and whether to fetch Nepal Rastra Bank's daily rates. */
export const SaveGroupSettingsInput = z.object({
  reportingCurrency: currency,
  nrbFeed: z.boolean(),
});
export type SaveGroupSettingsData = z.output<typeof SaveGroupSettingsInput>;

/** How many `quote` one `base` is worth on a date, up to 8 decimals: `INR → NPR 1.60075`. */
export const SaveFxRateInput = z.object({
  rateDate: z.iso.date(),
  baseCurrency: currency,
  quoteCurrency: currency,
  rate: z.string().trim().regex(/^\d{1,10}(?:\.\d{1,8})?$/).refine(rate => /[1-9]/.test(rate)),
}).refine(input => input.baseCurrency !== input.quoteCurrency, { path: ['quoteCurrency'], message: 'same' });
export type SaveFxRateData = z.output<typeof SaveFxRateInput>;

export const DeleteFxRateInput = z.object({ id: z.uuid() });
export type DeleteFxRateData = z.output<typeof DeleteFxRateInput>;

/** NRB's rates for a span of days now, rather than waiting for the nightly fetch (at most 31 days). */
export const FetchNrbRatesInput = z.object({ from: z.iso.date(), to: z.iso.date() })
  .refine(input => input.from <= input.to, { path: ['to'], message: 'before_from' });
export type FetchNrbRatesData = z.output<typeof FetchNrbRatesInput>;

/** The longest span one NRB fetch covers. */
export const NRB_MAX_DAYS = 31;
