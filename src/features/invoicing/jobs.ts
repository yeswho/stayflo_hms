import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { eq } from 'drizzle-orm';
import { cbmsTarget } from '@/libs/CbmsEnv';
import { loadKeyring } from '@/libs/KeyringEnv';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import messages from '@/locales/en.json';
import { objectRef, putObject } from '@/server/storage';
import { fakeCbms, irdCbms } from './cbms/client';
import { invoiceDocumentHtml } from './document';
import { htmlToPdf } from './pdf';
import { invoice } from './schema';
import { runCbmsSync } from './service/cbms';
import { loadInvoiceDocument } from './service/document';

// `invoice.render_pdf` (tenant, `exports` queue; Unit 4.8): prints an issued invoice or credit note to PDF
// and stores it under `org/{org}/property/{property}/invoice_pdf/{invoiceId}.pdf`. Idempotent: a stored
// PDF isn't rendered again (pdf_key is set once). Without storage the job does nothing; the print view
// still works.

export const renderInvoicePdf: JobHandler<TopicPayload<'invoice.render_pdf'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const loaded = await loadInvoiceDocument(tx, scope, payload.invoiceId);
  if (!loaded) {
    return { status: 'missing' };
  }
  if (loaded.pdfKey) {
    return { status: 'exists', key: loaded.pdfKey };
  }
  // The active storage target now; the stored reference keeps naming it after the active one changes
  const key = await objectRef(`org/${scope.orgId}/property/${scope.propertyId}/invoice_pdf/${payload.invoiceId}.pdf`);
  if (!key) {
    return { status: 'skipped', reason: 'storage_not_configured' };
  }
  // The archived PDF is the original (print #0), in English with the amount also in Nepali words
  const html = invoiceDocumentHtml({ ...loaded.data, printNo: 0 }, messages.InvoiceDocument, 'en', loaded.branding);
  const pdf = await htmlToPdf(html);
  await putObject(scope, 'invoice_pdf', key, pdf, 'application/pdf');
  await tx.update(invoice).set({ pdfKey: key }).where(eq(invoice.id, payload.invoiceId));
  return { status: 'stored', key, bytes: pdf.byteLength };
};

// `invoice.issued`, `credit_note.issued` and `cbms.sync` (tenant, Unit 11.1): post a Nepal document to IRD's
// CBMS. The first two start a document's first chain; `cbms.sync` is every later attempt.

function cbmsDeps() {
  const env = loadWorkerEnv();
  const target = cbmsTarget(env);
  return { client: target.kind === 'fake' ? fakeCbms : irdCbms(target.baseUrl), keyring: loadKeyring(), now: new Date() };
}

const syncFirst: JobHandler<TopicPayload<'invoice.issued'>> = async ({ tx, orgId, payload }) =>
  ({ invoiceId: payload.invoiceId, ...await runCbmsSync(tx, { orgId: orgId!, propertyId: payload.propertyId }, { invoiceId: payload.invoiceId, seq: 1 }, cbmsDeps()) });

export const cbmsInvoiceIssued = syncFirst;
export const cbmsCreditNoteIssued: JobHandler<TopicPayload<'credit_note.issued'>> = syncFirst;

export const cbmsSyncJob: JobHandler<TopicPayload<'cbms.sync'>> = async ({ tx, orgId, payload }) =>
  ({ invoiceId: payload.invoiceId, ...await runCbmsSync(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload, cbmsDeps()) });
