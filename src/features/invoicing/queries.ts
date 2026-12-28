import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { withTenant } from '@/server/db';
import { cbmsSync, invoice } from './schema';
import { cbmsOverview } from './service/cbms';
import { loadInvoiceDocument } from './service/document';
import { invoiceNumber } from './service/invoices';
import 'server-only';

// Invoice reads (Unit 4.8). Money crosses to the page as minor units in strings.

export type InvoiceRow = {
  id: string;
  series: 'invoice' | 'credit_note';
  number: string;
  folioId: string;
  buyerName: string;
  buyerPan: string | null;
  issuedBusinessDate: string;
  totalMinor: string;
  printCount: number;
  pdfReady: boolean;
  /** For an invoice: its credit note's number, if it has one. For a credit note: the invoice it cancels. */
  related: string | null;
  /** Where it is with IRD's CBMS (Nepal, Unit 11.1); null for other markets and documents from before. */
  cbms: { status: 'pending' | 'synced' | 'failed'; reason: string | null } | null;
};

const note = alias(invoice, 'related');

/** The invoices and credit notes of some folio windows, oldest first. */
export function getFolioInvoices(ctx: TenantContext, folioIds: string[]): Promise<InvoiceRow[]> {
  if (folioIds.length === 0) {
    return Promise.resolve([]);
  }
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ invoice, related: { id: note.id, series: note.series, fiscalYear: note.fiscalYear, number: note.number }, cbms: { status: cbmsSync.status, reason: cbmsSync.reason } })
      .from(invoice)
      .leftJoin(note, eq(note.refInvoiceId, invoice.id))
      .leftJoin(cbmsSync, eq(cbmsSync.invoiceId, invoice.id))
      .where(and(eq(invoice.orgId, ctx.orgId), eq(invoice.propertyId, ctx.propertyId), inArray(invoice.folioId, folioIds)))
      .orderBy(asc(invoice.issuedAt), asc(invoice.series), asc(invoice.number));
    const byId = new Map(rows.map(r => [r.invoice.id, r.invoice]));
    return rows.map(({ invoice: inv, related, cbms }) => {
      const ref = inv.refInvoiceId ? byId.get(inv.refInvoiceId) : null;
      return {
        id: inv.id,
        series: inv.series,
        number: invoiceNumber(inv),
        folioId: inv.folioId,
        buyerName: inv.buyerName,
        buyerPan: inv.buyerPan,
        issuedBusinessDate: inv.issuedBusinessDate,
        totalMinor: inv.totals.totalMinor,
        printCount: inv.printCount,
        pdfReady: inv.pdfKey !== null,
        related: related?.id ? invoiceNumber({ series: related.series!, fiscalYear: related.fiscalYear!, number: related.number! }) : ref ? invoiceNumber(ref) : null,
        cbms: cbms?.status ? { status: cbms.status, reason: cbms.reason } : null,
      };
    });
  });
}

/** One invoice as the print view shows it; null when there's no such invoice here. */
export function getInvoiceDocument(ctx: TenantContext, invoiceId: string) {
  return withTenant(ctx, async (tx) => {
    const loaded = await loadInvoiceDocument(tx, ctx, invoiceId);
    return loaded ? { data: loaded.data, branding: loaded.branding } : null;
  });
}

export type CbmsOverview = Awaited<ReturnType<typeof cbmsOverview>>;

/** Settings → IRD (CBMS): the login's state and the documents not yet in CBMS (Unit 11.1). */
export function getCbmsOverview(ctx: TenantContext): Promise<CbmsOverview> {
  return withTenant(ctx, tx => cbmsOverview(tx, ctx));
}
