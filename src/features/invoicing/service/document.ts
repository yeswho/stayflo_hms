import type { InvoiceDocumentData } from '../document';
import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { loadPrintBranding } from '@/features/tenancy';
import { invoice } from '../schema';
import { invoiceNumber } from './invoices';
import 'server-only';

const original = alias(invoice, 'original');

/** What the printed invoice shows, for the print view and the PDF job; null when there's no such invoice. */
export async function loadInvoiceDocument(tx: DbExecutor, scope: { orgId: string; propertyId: string }, invoiceId: string) {
  const [row] = await tx
    .select({ invoice, ref: { series: original.series, fiscalYear: original.fiscalYear, number: original.number } })
    .from(invoice)
    .leftJoin(original, eq(original.id, invoice.refInvoiceId))
    .where(and(eq(invoice.orgId, scope.orgId), eq(invoice.propertyId, scope.propertyId), eq(invoice.id, invoiceId)));
  if (!row) {
    return null;
  }
  const { invoice: inv, ref } = row;
  const data: InvoiceDocumentData = {
    series: inv.series,
    number: invoiceNumber(inv),
    fiscalYear: inv.fiscalYear,
    refNumber: ref?.series ? invoiceNumber({ series: ref.series, fiscalYear: ref.fiscalYear!, number: ref.number! }) : null,
    reason: inv.reason,
    issuedBusinessDate: inv.issuedBusinessDate,
    buyerName: inv.buyerName,
    buyerPan: inv.buyerPan,
    seller: inv.seller,
    currency: inv.currency,
    lines: inv.lines,
    totals: inv.totals,
    printNo: inv.printCount,
  };
  // The group's branding as it is now (Unit 7.4); not part of the frozen invoice
  const branding = await loadPrintBranding(tx, scope.orgId);
  return { data, branding, pdfKey: inv.pdfKey, folioId: inv.folioId };
}
