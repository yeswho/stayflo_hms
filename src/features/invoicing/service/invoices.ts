import type { CreditNoteData, IssueInvoiceData } from '../model';
import type { InvoiceLine, InvoiceSeller, InvoiceTotals } from '../schema';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { lockFolio, reversePosting } from '@/features/folio';
import { chargeCode, folio, folioPosting, property, taxCode } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { checkTaxId } from '@/server/taxId';
import { fiscalYearOf } from '@/utils/fiscal-year';
import { marketOf, MARKETS } from '@/utils/markets';
import { invoice, invoicePosting, invoiceSequence } from '../schema';
import { queueCbms } from './cbms';
import 'server-only';

// Issuing invoices and credit notes (FR-13.1–13.3, ADR-013/014, Unit 4.8). An invoice bills every charge
// of a folio window not yet invoiced, snapshots its lines and totals, and takes the next number of its
// fiscal year's series under the sequence row's lock, so numbers are gap-free and a rolled-back issue
// consumes none. A credit note cancels a whole invoice by reversing its charges.

type Audit = (entry: AuditEntry) => Promise<void>;
type Series = 'invoice' | 'credit_note';

/** `2082/83-000123`, or `CN-2082/83-000004` for a credit note. */
export const invoiceNumber = (row: { series: Series; fiscalYear: string; number: number }) =>
  `${row.series === 'credit_note' ? 'CN-' : ''}${row.fiscalYear}-${String(row.number).padStart(6, '0')}`;

/**
 * The next number of a series: an upsert that creates the counter at 2 (handing out 1) or increments it.
 * Its row lock lasts until COMMIT, so a second issue waits for the first and a rollback gives the number back.
 */
async function nextNumber(tx: DbExecutor, scope: { orgId: string; propertyId: string }, fiscalYear: string, series: Series): Promise<number> {
  const [row] = await tx
    .insert(invoiceSequence)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, fiscalYear, series, nextNo: 2 })
    .onConflictDoUpdate({ target: [invoiceSequence.propertyId, invoiceSequence.fiscalYear, invoiceSequence.series], set: { nextNo: sql`${invoiceSequence.nextNo} + 1` } })
    .returning({ nextNo: invoiceSequence.nextNo });
  return row!.nextNo - 1;
}

async function sellerOf(tx: DbExecutor, ctx: TenantContext): Promise<InvoiceSeller> {
  const [row] = await tx.select({ name: property.name, pan: property.taxId, address: property.address, country: property.country }).from(property).where(eq(property.id, ctx.propertyId));
  const address = row?.address ? [row.address.line1, row.address.line2, row.address.city, row.address.district].filter(Boolean).join(', ') : '';
  return { name: row?.name ?? ctx.propertyName, pan: row?.pan ?? null, address: address || null, taxIdKind: MARKETS[marketOf(row?.country ?? ctx.country)].taxId };
}

type Posting = typeof folioPosting.$inferSelect;

/**
 * Printed lines and totals for a set of postings. A charge and its reversal both in the set cancel out and
 * aren't printed; neither is a charge moved off this window together with its out-line. Taxes are summed
 * by tax code. The last compound layer holds the output taxes (Nepal's VAT, India's CGST and SGST); the
 * taxable amount is the net plus every earlier layer (Nepal's service charge), as IRD and GST invoices show.
 */
async function summarize(tx: DbExecutor, billable: Posting[]) {
  const ids = new Set(billable.map(p => p.id));
  const skip = new Set<string>();
  for (const posting of billable) {
    const pair = posting.reversesPostingId ?? posting.movesPostingId;
    if (posting.parentPostingId === null && pair && ids.has(pair)) {
      skip.add(posting.id);
      skip.add(pair);
    }
  }
  const roots = billable.filter(p => p.parentPostingId === null && !skip.has(p.id));
  const children = billable.filter(p => p.parentPostingId !== null && !skip.has(p.parentPostingId));
  const codeIds = [...new Set(roots.map(p => p.chargeCodeId).filter((id): id is string => Boolean(id)))];
  const codes = new Map(codeIds.length === 0 ? [] : (await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode).where(inArray(chargeCode.id, codeIds))).map(c => [c.id, c.code]));
  const taxIds = [...new Set(children.map(p => p.taxCodeId).filter((id): id is string => Boolean(id)))];
  const taxNames = new Map(taxIds.length === 0 ? [] : (await tx.select({ id: taxCode.id, code: taxCode.code, name: taxCode.name, order: taxCode.compoundOrder }).from(taxCode).where(inArray(taxCode.id, taxIds))).map(t => [t.id, t]));
  const lines: InvoiceLine[] = roots.map(p => ({
    date: p.businessDate,
    description: p.description,
    code: p.chargeCodeId ? codes.get(p.chargeCodeId) ?? null : null,
    quantity: p.quantity,
    unitAmountMinor: (p.quantity === 0 ? 0n : p.amountMinor / BigInt(p.quantity)).toString(),
    amountMinor: p.amountMinor.toString(),
  }));
  const byCode = new Map<string, { code: string; name: string; order: number; amount: bigint }>();
  for (const tax of children) {
    const name = taxNames.get(tax.taxCodeId!);
    const key = name?.code ?? tax.taxCodeId!;
    const entry = byCode.get(key) ?? { code: key, name: name?.name ?? key, order: name?.order ?? 0, amount: 0n };
    entry.amount += tax.amountMinor;
    byCode.set(key, entry);
  }
  const net = roots.reduce((sum, p) => sum + p.amountMinor, 0n);
  // In compound order, as the guest reads them: service charge, then VAT on top
  const taxes = [...byCode.values()].filter(t => t.amount !== 0n).sort((a, b) => a.order - b.order || a.code.localeCompare(b.code));
  const taxTotal = taxes.reduce((sum, t) => sum + t.amount, 0n);
  const lastOrder = Math.max(...taxes.map(t => t.order));
  const output = taxes.filter(t => t.order === lastOrder).reduce((sum, t) => sum + t.amount, 0n);
  return { lines, net, taxes: taxes.map(t => ({ ...t, output: t.order === lastOrder })), total: net + taxTotal, taxable: net + taxTotal - output };
}

const asTotals = (s: Awaited<ReturnType<typeof summarize>>, paid: bigint, balance: bigint): InvoiceTotals => ({
  netMinor: s.net.toString(),
  taxes: s.taxes.map(t => ({ code: t.code, name: t.name, amountMinor: t.amount.toString(), output: t.output })),
  taxableMinor: s.taxable.toString(),
  totalMinor: s.total.toString(),
  paidMinor: paid.toString(),
  balanceMinor: balance.toString(),
});

/**
 * Invoices every charge on a folio window that no invoice covers yet (FR-13.1). Refused when there is
 * nothing to print. The buyer is the window's payee unless given.
 */
export async function issueInvoice(ctx: TenantContext, tx: DbExecutor, input: IssueInvoiceData, audit: Audit) {
  checkTaxId(ctx.country, 'buyerPan', input.buyerPan);
  const window = await lockFolio(tx, ctx, input.folioId, { allowClosed: true });
  const postings = await tx
    .select()
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, ctx.orgId), eq(folioPosting.folioId, window.id)))
    .orderBy(asc(folioPosting.createdAt), asc(folioPosting.id));
  const invoiced = new Set((await tx
    .select({ id: invoicePosting.postingId })
    .from(invoicePosting)
    .innerJoin(folioPosting, eq(folioPosting.id, invoicePosting.postingId))
    .where(eq(folioPosting.folioId, window.id))).map(r => r.id));
  const billable = postings.filter(p => !invoiced.has(p.id) && (p.kind === 'charge' || p.kind === 'tax' || p.kind === 'adjustment'));
  const summary = await summarize(tx, billable);
  if (summary.lines.length === 0) {
    throw new DomainError('CONFLICT', 'There is nothing on this window to invoice.', { fieldErrors: { folioId: ['nothing_to_invoice'] } });
  }
  const paid = -postings.filter(p => p.kind === 'payment' || p.kind === 'refund').reduce((sum, p) => sum + p.amountMinor, 0n);
  const balance = postings.reduce((sum, p) => sum + p.amountMinor, 0n);
  const fiscalYear = fiscalYearOf(ctx.fiscalCalendar, ctx.businessDate).label;
  const number = await nextNumber(tx, ctx, fiscalYear, 'invoice');
  const [issued] = await tx
    .insert(invoice)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      series: 'invoice',
      fiscalYear,
      number,
      folioId: window.id,
      buyerName: input.buyerName ?? window.payeeName,
      buyerPan: input.buyerPan ?? window.payeePan,
      seller: await sellerOf(tx, ctx),
      currency: ctx.currency,
      lines: summary.lines,
      totals: asTotals(summary, paid, balance),
      issuedBusinessDate: ctx.businessDate,
      issuedBy: ctx.userId,
    })
    .returning({ id: invoice.id });
  await tx.insert(invoicePosting).values(billable.map(p => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, invoiceId: issued!.id, postingId: p.id })));
  await emit(tx, 'invoice.render_pdf', { propertyId: ctx.propertyId, invoiceId: issued!.id });
  await queueCbms(tx, ctx, issued!.id, 'invoice');
  const display = invoiceNumber({ series: 'invoice', fiscalYear, number });
  await audit({ action: 'invoice.issue', entityType: 'invoice', entityId: issued!.id, after: { number: display, folioId: window.id, totalMinor: summary.total.toString() } });
  return { id: issued!.id, number: display, totalMinor: summary.total.toString() };
}

/**
 * Invoices each window of a reservation that has charges not yet invoiced (check-out, FR-8.4). Windows
 * with nothing to invoice are skipped.
 */
export async function issueReservationInvoices(ctx: TenantContext, tx: DbExecutor, reservationId: string, audit: Audit) {
  const windows = await tx
    .select({ id: folio.id })
    .from(folio)
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.reservationId, reservationId)))
    .orderBy(asc(folio.windowNo));
  const issued = [];
  for (const window of windows) {
    const made = await invoiceWindow(ctx, tx, window.id, audit);
    if (made) {
      issued.push(made);
    }
  }
  return issued;
}

/**
 * Invoices what is left on one window to its payee, or returns null when there is nothing to invoice
 * (check-out, and a transfer to the city ledger, Unit 11.3).
 */
export async function invoiceWindow(ctx: TenantContext, tx: DbExecutor, folioId: string, audit: Audit) {
  try {
    return await issueInvoice(ctx, tx, { folioId, buyerName: null, buyerPan: null }, audit);
  } catch (error) {
    if (error instanceof DomainError && error.fieldErrors?.folioId?.[0] === 'nothing_to_invoice') {
      return null;
    }
    throw error;
  }
}

/**
 * Cancels a whole invoice by a credit note (FR-13.2): reverses every charge it billed (with its taxes) on
 * today's business date, and records the negated lines and totals under the next credit-note number.
 * One per invoice; a credit note itself can't be credited. Re-invoicing the corrected charges is a new invoice.
 */
export async function issueCreditNote(ctx: TenantContext, tx: DbExecutor, input: CreditNoteData, audit: Audit) {
  const [original] = await tx
    .select()
    .from(invoice)
    .where(and(eq(invoice.orgId, ctx.orgId), eq(invoice.propertyId, ctx.propertyId), eq(invoice.id, input.invoiceId)))
    .for('update');
  if (!original) {
    throw new DomainError('NOT_FOUND', 'There is no such invoice.', { fieldErrors: { invoiceId: ['not_found'] } });
  }
  if (original.series !== 'invoice') {
    throw new DomainError('CONFLICT', 'A credit note can\'t be credited.', { fieldErrors: { invoiceId: ['credit_note'] } });
  }
  const [existing] = await tx.select({ id: invoice.id }).from(invoice).where(eq(invoice.refInvoiceId, original.id));
  if (existing) {
    throw new DomainError('CONFLICT', 'This invoice already has a credit note.', { fieldErrors: { invoiceId: ['credited'] } });
  }
  // The charges it billed that aren't reversed or moved (a pair cancelled before invoicing isn't printed)
  const undone = sql`not exists (select 1 from folio_posting r where r.reverses_posting_id = ${folioPosting.id} or r.moves_posting_id = ${folioPosting.id})`;
  const roots = await tx
    .select({ id: folioPosting.id })
    .from(invoicePosting)
    .innerJoin(folioPosting, eq(folioPosting.id, invoicePosting.postingId))
    .where(and(
      eq(invoicePosting.invoiceId, original.id),
      isNull(folioPosting.parentPostingId),
      isNull(folioPosting.reversesPostingId),
      isNull(folioPosting.movesPostingId),
      inArray(folioPosting.kind, ['charge', 'adjustment']),
      undone,
    ))
    .orderBy(asc(folioPosting.createdAt), asc(folioPosting.id));
  const reversals: string[] = [];
  for (const root of roots) {
    const reversed = await reversePosting(ctx, tx, { postingId: root.id, reason: `Credit note: ${input.reason}`.slice(0, 200) }, audit, { creditNote: true });
    reversals.push(reversed.id);
  }
  const reversalRows = reversals.length === 0
    ? []
    : await tx.select().from(folioPosting).where(and(eq(folioPosting.orgId, ctx.orgId), sql`(${inArray(folioPosting.id, reversals)} or ${inArray(folioPosting.parentPostingId, reversals)})`));
  const negate = (minor: string) => (-BigInt(minor)).toString();
  const balance = (await tx.select({ sum: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` }).from(folioPosting).where(eq(folioPosting.folioId, original.folioId)))[0]!.sum;
  const fiscalYear = fiscalYearOf(ctx.fiscalCalendar, ctx.businessDate).label;
  const number = await nextNumber(tx, ctx, fiscalYear, 'credit_note');
  const [note] = await tx
    .insert(invoice)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      series: 'credit_note',
      fiscalYear,
      number,
      folioId: original.folioId,
      refInvoiceId: original.id,
      reason: input.reason,
      buyerName: original.buyerName,
      buyerPan: original.buyerPan,
      seller: await sellerOf(tx, ctx),
      currency: original.currency,
      lines: original.lines.map(line => ({ ...line, quantity: -line.quantity, amountMinor: negate(line.amountMinor) })),
      totals: {
        netMinor: negate(original.totals.netMinor),
        taxes: original.totals.taxes.map(t => ({ ...t, amountMinor: negate(t.amountMinor) })),
        taxableMinor: negate(original.totals.taxableMinor),
        totalMinor: negate(original.totals.totalMinor),
        paidMinor: '0',
        balanceMinor: balance,
      },
      issuedBusinessDate: ctx.businessDate,
      issuedBy: ctx.userId,
    })
    .returning({ id: invoice.id });
  if (reversalRows.length > 0) {
    await tx.insert(invoicePosting).values(reversalRows.map(p => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, invoiceId: note!.id, postingId: p.id })));
  }
  await emit(tx, 'invoice.render_pdf', { propertyId: ctx.propertyId, invoiceId: note!.id });
  await queueCbms(tx, ctx, note!.id, 'credit_note');
  const display = invoiceNumber({ series: 'credit_note', fiscalYear, number });
  await audit({ action: 'invoice.credit_note', entityType: 'invoice', entityId: note!.id, before: { invoice: invoiceNumber(original) }, after: { number: display, reason: input.reason, reversed: reversals.length } });
  return { id: note!.id, number: display };
}

/**
 * Counts a print or a PDF download of an invoice (FR-13.3): the first is the original, every later one a
 * copy, numbered. Returns the print number the document shows.
 */
export async function recordPrint(ctx: TenantContext, tx: DbExecutor, input: { invoiceId: string; pdf: boolean }, audit: Audit) {
  const [row] = await tx
    .update(invoice)
    .set({ printCount: sql`${invoice.printCount} + 1`, lastPrintedAt: new Date() })
    .where(and(eq(invoice.orgId, ctx.orgId), eq(invoice.propertyId, ctx.propertyId), eq(invoice.id, input.invoiceId)))
    .returning({ printCount: invoice.printCount, series: invoice.series, fiscalYear: invoice.fiscalYear, number: invoice.number, pdfKey: invoice.pdfKey });
  if (!row) {
    throw new DomainError('NOT_FOUND', 'There is no such invoice.', { fieldErrors: { invoiceId: ['not_found'] } });
  }
  if (input.pdf && !row.pdfKey) {
    throw new DomainError('CONFLICT', 'The PDF isn\'t ready yet.', { fieldErrors: { invoiceId: ['pdf_pending'] } });
  }
  await audit({ action: input.pdf ? 'invoice.download' : 'invoice.print', entityType: 'invoice', entityId: input.invoiceId, after: { number: invoiceNumber(row), print: row.printCount } });
  return { printNo: row.printCount, pdfKey: row.pdfKey };
}
