import type { InvoiceDocumentData } from '../document';
import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { kotItemsFor } from '@/features/folio';
import { loadPrintBranding } from '@/features/tenancy';
import { folioPosting } from '@/models/Schema';
import { invoice, invoicePosting } from '../schema';
import { invoiceNumber } from './invoices';
import 'server-only';

const original = alias(invoice, 'original');

/**
 * The room-service items behind an invoice's `KOT n · <code>` lines, oldest KOT first, from the same helper
 * as the folio panel. Read at print time from the order snapshots (they never change), not frozen into the
 * invoice. A charge reversed or moved off the window on this same invoice nets out of its printed lines, so
 * its items are left out too; a charge moved in from another window brings its items.
 */
async function orderedItemsOf(tx: DbExecutor, scope: { orgId: string; propertyId: string }, invoiceId: string) {
  const postings = await tx
    .select({ id: folioPosting.id, reverses: folioPosting.reversesPostingId, moves: folioPosting.movesPostingId })
    .from(invoicePosting)
    .innerJoin(folioPosting, eq(folioPosting.id, invoicePosting.postingId))
    .where(and(eq(invoicePosting.orgId, scope.orgId), eq(invoicePosting.propertyId, scope.propertyId), eq(invoicePosting.invoiceId, invoiceId)));
  const cancelled = new Set(postings.flatMap(p => [p.reverses, p.moves].filter((id): id is string => Boolean(id))));
  const kept = postings.filter(p => !cancelled.has(p.id) && !p.reverses && !p.moves).map(p => p.id);
  const items = [...(await kotItemsFor(tx, scope, kept)).values()].flat().map(({ id: _id, ...item }) => item);
  return items.sort((a, b) => a.businessDate.localeCompare(b.businessDate) || a.kotNo - b.kotNo || a.name.localeCompare(b.name));
}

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
    orderedItems: inv.series === 'invoice' ? await orderedItemsOf(tx, scope, inv.id) : [],
  };
  // The group's branding as it is now (Unit 7.4); not part of the frozen invoice
  const branding = await loadPrintBranding(tx, scope.orgId);
  return { data, branding, pdfKey: inv.pdfKey, folioId: inv.folioId };
}
