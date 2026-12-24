import type { InvoiceDocumentLabels } from '@/features/invoicing/document';
import { getMessages } from 'next-intl/server';
import * as z from 'zod';
import { invoiceDocumentHtml } from '@/features/invoicing/document';
import { getInvoiceDocument } from '@/features/invoicing/queries';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';

// The print view of an invoice or credit note (FR-13.1, FR-13.3; Unit 4.8): the same self-contained
// document the worker prints to PDF, in the staff member's language. Reading it changes nothing: the
// Print button counts the print (an action) before opening this page, which then shows the copy number.

type Params = { params: Promise<{ locale: string; propertySlug: string; invoiceId: string }> };

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(request: Request, { params }: Params) {
  const { locale, propertySlug, invoiceId } = await params;
  if (!z.uuid().safeParse(invoiceId).success) {
    return notFound();
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch (error) {
    if (error instanceof DomainError) {
      return notFound();
    }
    throw error;
  }
  if (!can(ctx, 'folio.read')) {
    return notFound();
  }
  const doc = await getInvoiceDocument(ctx, invoiceId);
  if (!doc) {
    return notFound();
  }
  const language = locale === 'ne' ? 'ne' : 'en';
  const messages = await getMessages({ locale: language });
  const html = invoiceDocumentHtml(doc.data, messages.InvoiceDocument as InvoiceDocumentLabels, language, doc.branding);
  // Opened by the Print button: bring up the browser's print dialog once the document has laid out
  const autoPrint = new URL(request.url).searchParams.get('print') === '1';
  return new Response(autoPrint ? html.replace('</body>', '<script>addEventListener(\'load\', () => print());</script>\n</body>') : html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // Guest names and PANs: never cached by a browser or proxy
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
