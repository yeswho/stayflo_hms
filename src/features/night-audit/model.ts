import * as z from 'zod';

// Inputs of the night audit actions (Unit 4.9).

/** Leave pre-check items to the audit (FR-14.1): one, or every open item of a check at once. */
export const AcknowledgeInput = z.object({
  check: z.enum(['arrival', 'departure', 'house_folio', 'payment_intent', 'kitchen_order', 'expense_waiting', 'cash_count']),
  itemIds: z.array(z.uuid()).min(1).max(500),
  note: z.preprocess(value => (typeof value === 'string' && value.trim() === '' ? null : value), z.string().trim().max(200).nullable()),
});
export type AcknowledgeData = z.output<typeof AcknowledgeInput>;

/** The steps of a run in order (ARCHITECTURE §7.3). */
export const AUDIT_STEPS = ['no_shows', 'room_charges', 'journal', 'statistics', 'close_day', 'exports'] as const;
export type AuditStep = (typeof AUDIT_STEPS)[number];

/** Start the audit of the business date (it takes nothing: the date is the property's). */
export const StartInput = z.object({});

/** Retry a failed run from the step that failed (FR-14.4). */
export const RetryInput = z.object({ runId: z.uuid() });
export type RetryData = z.output<typeof RetryInput>;
