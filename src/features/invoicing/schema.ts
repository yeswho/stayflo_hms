// Invoicing tables (ARCHITECTURE §6.3 "Finance", ADR-013/014, Unit 4.8). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import type { TaxIdKind } from '../../utils/markets';
import { sql } from 'drizzle-orm';
import { bigint, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { folio, folioPosting } from '../folio/schema';
import { property } from '../tenancy/schema';

export const invoiceSeriesEnum = pgEnum('invoice_series', ['invoice', 'credit_note']);

/**
 * The next number of a series per property and fiscal year (ADR-013). Issuing increments it with an upsert
 * in the same transaction as the invoice: the row stays locked until COMMIT, so concurrent issues queue and
 * a rolled-back issue gives its number back. Numbers are gap-free.
 */
export const invoiceSequence = pgTable(
  'invoice_sequence',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    /** `2082/83` (Nepal) or `2026` (Gregorian), from fiscalYearOf(). */
    fiscalYear: text('fiscal_year').notNull(),
    series: invoiceSeriesEnum('series').notNull(),
    nextNo: bigint('next_no', { mode: 'number' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.fiscalYear, t.series] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('invoice_sequence_next', sql`${t.nextNo} >= 1`),
  ],
);

/** A printed line, snapshotted at issue: the invoice never changes even if the folio does. */
export type InvoiceLine = {
  date: string;
  description: string;
  code: string | null;
  quantity: number;
  unitAmountMinor: string;
  amountMinor: string;
};
/** Totals at issue, minor units as strings. `taxable` is everything VAT is charged on. */
export type InvoiceTotals = {
  netMinor: string;
  /** `output`: printed after the taxable amount (the last compound layer); absent before Unit 8.1, where it was the `VAT` code. */
  taxes: Array<{ code: string; name: string; amountMinor: string; output?: boolean }>;
  taxableMinor: string;
  totalMinor: string;
  /** Paid on the folio by the time of issue, and what was still owed. */
  paidMinor: string;
  balanceMinor: string;
};
/** Who issued it, as it was at issue (FR-13.1). */
/**
 * The seller as printed, frozen on the invoice. `pan` is the tax ID whatever the market; `taxIdKind` names
 * it (Unit 8.1) and is absent on invoices issued before, which are Nepal PAN.
 */
export type InvoiceSeller = { name: string; pan: string | null; address: string | null; taxIdKind?: TaxIdKind };

/**
 * An invoice or credit note (FR-13.1–13.3). **Immutable** except the print fields: a trigger refuses
 * every DELETE and any UPDATE beyond `print_count` (only up), `last_printed_at` and `pdf_key` (set once).
 * A correction is a credit note (`ref_invoice_id`, one per invoice), never an edit or a void.
 */
export const invoice = pgTable(
  'invoice',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    series: invoiceSeriesEnum('series').notNull(),
    fiscalYear: text('fiscal_year').notNull(),
    number: bigint('number', { mode: 'number' }).notNull(),
    folioId: uuid('folio_id').notNull(),
    refInvoiceId: uuid('ref_invoice_id'),
    reason: text('reason'),
    buyerName: text('buyer_name').notNull(),
    buyerPan: text('buyer_pan'),
    seller: jsonb('seller').$type<InvoiceSeller>().notNull(),
    currency: text('currency').notNull(),
    lines: jsonb('lines').$type<InvoiceLine[]>().notNull(),
    totals: jsonb('totals').$type<InvoiceTotals>().notNull(),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
    issuedBusinessDate: date('issued_business_date').notNull(),
    issuedBy: text('issued_by').notNull(),
    printCount: integer('print_count').default(0).notNull(),
    lastPrintedAt: timestamp('last_printed_at', { withTimezone: true }),
    pdfKey: text('pdf_key'),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'invoice_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'invoice_ref_fk', columns: [t.refInvoiceId], foreignColumns: [t.id] }),
    unique('invoice_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('invoice_number_unique').on(t.propertyId, t.fiscalYear, t.series, t.number),
    // One credit note per invoice
    unique('invoice_ref_unique').on(t.refInvoiceId),
    index('invoice_folio_idx').on(t.folioId),
    check('invoice_number', sql`${t.number} >= 1`),
    check('invoice_credit_note', sql`(${t.series} = 'credit_note') = (${t.refInvoiceId} is not null) and (${t.series} = 'invoice' or length(trim(${t.reason})) >= 3)`),
    // The buyer's tax ID in the seller's market format (PAN, GSTIN or other; Unit 8.1), checked by the service
    check('invoice_buyer', sql`length(trim(${t.buyerName})) between 1 and 120 and (${t.buyerPan} is null or ${t.buyerPan} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$')`),
    check('invoice_print_count', sql`${t.printCount} >= 0`),
  ],
);

/**
 * Which postings an invoice or credit note covers (append-only). A posting is on at most one: the invoice
 * that billed it, or the credit note whose reversal it is. The ledger refuses to reverse or move a posting
 * on an invoice that hasn't been credited.
 */
export const invoicePosting = pgTable(
  'invoice_posting',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    invoiceId: uuid('invoice_id').notNull(),
    postingId: uuid('posting_id').notNull(),
  },
  t => [
    primaryKey({ columns: [t.postingId] }),
    foreignKey({ name: 'invoice_posting_invoice_fk', columns: [t.orgId, t.propertyId, t.invoiceId], foreignColumns: [invoice.orgId, invoice.propertyId, invoice.id] }),
    foreignKey({ name: 'invoice_posting_posting_fk', columns: [t.postingId], foreignColumns: [folioPosting.id] }),
    index('invoice_posting_invoice_idx').on(t.invoiceId),
  ],
);
