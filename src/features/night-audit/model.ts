import * as z from 'zod';

// Inputs of the night audit actions (Unit 4.9).

/** Leave pre-check items to the audit (FR-14.1): one, or every open item of a check at once. */
export const AcknowledgeInput = z.object({
  check: z.enum(['arrival', 'departure', 'house_folio', 'payment_intent']),
  itemIds: z.array(z.uuid()).min(1).max(500),
  note: z.preprocess(value => (typeof value === 'string' && value.trim() === '' ? null : value), z.string().trim().max(200).nullable()),
});
export type AcknowledgeData = z.output<typeof AcknowledgeInput>;
