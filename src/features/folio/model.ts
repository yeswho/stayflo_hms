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

const CATEGORIES = ['room', 'fnb', 'misc'] as const;
const optionalDate = z.preprocess(blankToNull, z.iso.date().nullable());

/**
 * A routing rule (FR-10.3, Unit 4.3): which charges of a reservation go to another window, and when.
 * `validTo` is exclusive, like a departure date.
 */
export const AddRoutingRuleInput = z.object({
  reservationId: z.uuid(),
  match: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('category'), category: z.enum(CATEGORIES) }),
    z.object({ kind: z.literal('code'), chargeCodeId: z.uuid() }),
  ]),
  targetFolioId: z.uuid(),
  validFrom: optionalDate,
  validTo: optionalDate,
}).refine(v => !v.validFrom || !v.validTo || v.validFrom < v.validTo, { path: ['validTo'], message: 'After the start' });
export type AddRoutingRuleData = z.output<typeof AddRoutingRuleInput>;

export const RemoveRoutingRuleInput = z.object({ id: z.uuid() });
export type RemoveRoutingRuleData = z.output<typeof RemoveRoutingRuleInput>;

/**
 * Move charges, each with its tax lines, to another window of this reservation or of another reservation
 * at the same property (FR-10.4, Unit 4.3). `to` is a folio id, or a confirmation number and window.
 */
export const TransferInput = z.object({
  postingIds: z.array(z.uuid()).min(1).max(50),
  to: z.union([
    z.object({ folioId: z.uuid() }),
    z.object({ confirmationNo: z.string().trim().toUpperCase().regex(/^[A-Z]{3}-\d{6,}$/), windowNo: z.number().int().min(1).max(9) }),
  ]),
});
export type TransferData = z.output<typeof TransferInput>;
