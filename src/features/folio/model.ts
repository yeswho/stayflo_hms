import * as z from 'zod';

// Folio inputs (Unit 4.2, FR-10.1, FR-10.2, FR-10.5, FR-10.6). Money arrives as a decimal string and
// becomes minor units in the property's currency in the service.

/** A positive price with at most the currency's decimals (checked when converted). */
const PRICE = /^\d{1,9}(?:\.\d{1,3})?$/;
const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const pan = z.preprocess(blankToNull, z.string().trim().regex(/^\d{9}$/, 'Nine digits').nullable());

export const PostChargeInput = z.object({
  folioId: z.uuid(),
  chargeCodeId: z.uuid(),
  quantity: z.number().int().min(1).max(999),
  unitPrice: z.string().trim().regex(PRICE).refine(v => !/^0+(?:\.0+)?$/.test(v), 'Not 0'),
  /** The price already contains the charge code's taxes. */
  taxInclusive: z.boolean(),
  /** Defaults to the charge code's name. */
  description: z.preprocess(blankToNull, z.string().trim().min(1).max(200).nullable()),
});
export type PostChargeData = z.output<typeof PostChargeInput>;

export const ReversePostingInput = z.object({
  postingId: z.uuid(),
  reason: z.string().trim().min(3).max(300),
});
export type ReversePostingData = z.output<typeof ReversePostingInput>;

export const AddWindowInput = z.object({
  reservationId: z.uuid(),
  payeeType: z.enum(['guest', 'company']),
  payeeName: z.string().trim().min(2).max(120),
  payeePan: pan,
});
export type AddWindowData = z.output<typeof AddWindowInput>;

export const CreateHouseAccountInput = z.object({
  payeeName: z.string().trim().min(2).max(120),
  payeePan: pan,
});
export type CreateHouseAccountData = z.output<typeof CreateHouseAccountInput>;
