'use server';

import { action } from '@/server/action';
import { presignDownload } from '@/server/storage';
import { CreditNoteInput, IssueInvoiceInput, PrintInvoiceInput } from './model';
import * as invoices from './service/invoices';

// Invoices and credit notes (FR-13.1–13.4, Unit 4.8). Issuing takes the next gap-free number in the
// same transaction; printing and PDF downloads are counted (FR-13.3).

export const issueInvoice = action(
  { name: 'invoice.issue', scope: 'property', permission: 'invoice.issue', idempotent: true, input: IssueInvoiceInput },
  ({ ctx, tx, input, audit }) => invoices.issueInvoice(ctx, tx, input, audit),
);

export const issueCreditNote = action(
  { name: 'invoice.credit_note', scope: 'property', permission: 'invoice.credit_note', idempotent: true, input: CreditNoteInput },
  ({ ctx, tx, input, audit }) => invoices.issueCreditNote(ctx, tx, input, audit),
);

/** Counts a print and returns its number; for a PDF, also a one-minute download link. */
export const printInvoice = action(
  { name: 'invoice.print', scope: 'property', permission: 'folio.read', input: PrintInvoiceInput },
  async ({ ctx, tx, input, audit }) => {
    const printed = await invoices.recordPrint(ctx, tx, input, audit);
    return { printNo: printed.printNo, url: input.pdf && printed.pdfKey ? await presignDownload(ctx, 'invoice_pdf', printed.pdfKey) : null };
  },
);
