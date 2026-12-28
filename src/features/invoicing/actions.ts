'use server';

import { action } from '@/server/action';
import { presignDownload } from '@/server/storage';
import { CreditNoteInput, IssueInvoiceInput, PrintInvoiceInput, RetryCbmsInput, SaveCbmsLoginInput } from './model';
import * as cbms from './service/cbms';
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

/** Saves the property's CBMS login (Unit 11.1) and sends again every document not yet in CBMS. */
export const saveCbmsLogin = action(
  { name: 'cbms.login.save', scope: 'property', permission: 'property.settings.manage', input: SaveCbmsLoginInput },
  ({ ctx, tx, input, audit }) => cbms.saveCbmsLogin(ctx, tx, input, audit),
);

/** Sends one document, or every one not yet in CBMS, again (not real-time). */
export const retryCbms = action(
  { name: 'cbms.retry', scope: 'property', permission: 'invoice.issue', input: RetryCbmsInput },
  ({ ctx, tx, input, audit }) => cbms.retryCbms(ctx, tx, input, audit),
);
