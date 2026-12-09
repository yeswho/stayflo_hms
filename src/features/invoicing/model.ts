import * as z from 'zod';

// Inputs of the invoicing actions (Unit 4.8).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** Invoice what a folio window hasn't been invoiced for (FR-13.1). Buyer defaults to the window's payee. */
export const IssueInvoiceInput = z.object({
  folioId: z.uuid(),
  buyerName: z.preprocess(blankToNull, z.string().trim().min(1).max(120).nullable()),
  /** Nepal PAN: 9 digits. */
  buyerPan: z.preprocess(blankToNull, z.string().trim().regex(/^\d{9}$/).nullable()),
});
export type IssueInvoiceData = z.output<typeof IssueInvoiceInput>;

/** Cancel an invoice by a credit note that reverses its charges (FR-13.2). Whole invoices only. */
export const CreditNoteInput = z.object({
  invoiceId: z.uuid(),
  reason: z.string().trim().min(3).max(200),
});
export type CreditNoteData = z.output<typeof CreditNoteInput>;

/** Count a print (or PDF download) of an invoice (FR-13.3). */
export const PrintInvoiceInput = z.object({
  invoiceId: z.uuid(),
  pdf: z.boolean().default(false),
});
