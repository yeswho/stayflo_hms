// Payables tables (accounts payable; ARCHITECTURE §7.15, ADR-043, Unit 15.1). Imported by drizzle-kit
// through src/models/Schema.ts, so only relative or package imports here.
//
// The mirror of the city ledger (ADR-035): a vendor is owed the hotel's purchase bills. Payments are
// allocated to bills, credit notes reduce one bill, and an unpaid bill can be cancelled; nothing is edited
// or deleted. A bill's open amount is total − Σ allocations − Σ credits − (its total, once cancelled).
// Every bill, payment, credit and cancellation is journaled when it is recorded.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account, journalEntry, tdsType } from '../accounting/schema';
import { paymentMethodEnum } from '../folio/schema';
import { property } from '../tenancy/schema';

/**
 * Someone the hotel buys from. `vat_registered` decides whether its bills carry input VAT;
 * `payment_terms_days` sets each bill's default due date. Switched off, never deleted.
 */
export const vendor = pgTable(
  'vendor',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    /** In the property's market format (PAN, GSTIN or other), checked by the service. */
    taxId: text('tax_id'),
    vatRegistered: boolean('vat_registered').default(false).notNull(),
    contactName: text('contact_name'),
    phone: text('phone'),
    email: text('email'),
    address: text('address'),
    paymentTermsDays: smallint('payment_terms_days').default(30).notNull(),
    /** The expense account a new bill line from this vendor starts with. */
    defaultAccountId: uuid('default_account_id'),
    isActive: boolean('is_active').default(true).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'vendor_default_account_fk', columns: [t.orgId, t.propertyId, t.defaultAccountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    unique('vendor_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('vendor_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('vendor_name', sql`length(trim(${t.name})) between 2 and 120`),
    check('vendor_tax_id', sql`${t.taxId} is null or ${t.taxId} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'`),
    check('vendor_email', sql`${t.email} is null or ${t.email} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`),
    check('vendor_phone', sql`${t.phone} is null or length(trim(${t.phone})) between 5 and 30`),
    check('vendor_terms', sql`${t.paymentTermsDays} between 0 and 365`),
  ],
);

/**
 * A vendor's bill, as the paper says: its number (once per vendor), its date, the lines before VAT and the
 * input VAT. Journaled when it is recorded: Dr each line's account and Input VAT, Cr Accounts payable.
 * **Append-only.**
 */
export const purchaseBill = pgTable(
  'purchase_bill',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    billNumber: text('bill_number').notNull(),
    billDate: date('bill_date').notNull(),
    /** The business date it was recorded on: its journal's date. */
    businessDate: date('business_date').notNull(),
    dueDate: date('due_date').notNull(),
    subtotalMinor: bigint('subtotal_minor', { mode: 'bigint' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'bigint' }).notNull(),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    note: text('note'),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'purchase_bill_vendor_fk', columns: [t.orgId, t.propertyId, t.vendorId], foreignColumns: [vendor.orgId, vendor.propertyId, vendor.id] }),
    foreignKey({ name: 'purchase_bill_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('purchase_bill_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('purchase_bill_number_unique').on(t.vendorId, sql`lower(${t.billNumber})`),
    index('purchase_bill_vendor_idx').on(t.vendorId, t.billDate),
    index('purchase_bill_property_date_idx').on(t.propertyId, t.businessDate),
    check('purchase_bill_number', sql`length(trim(${t.billNumber})) between 1 and 40`),
    check('purchase_bill_amounts', sql`${t.subtotalMinor} > 0 and ${t.vatMinor} >= 0 and ${t.totalMinor} = ${t.subtotalMinor} + ${t.vatMinor}`),
    check('purchase_bill_due', sql`${t.dueDate} >= ${t.billDate}`),
    check('purchase_bill_note', sql`${t.note} is null or length(trim(${t.note})) between 1 and 300`),
  ],
);

/**
 * One line of a bill: what was bought, charged to one account (an expense, or an asset such as Inventory).
 * Quantity in thousandths (2.5 kg is 2500). `amount_minor` is before VAT. **Append-only.**
 */
export const purchaseBillLine = pgTable(
  'purchase_bill_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    billId: uuid('bill_id').notNull(),
    lineNo: smallint('line_no').notNull(),
    accountId: uuid('account_id').notNull(),
    description: text('description').notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.billId, t.lineNo] }),
    foreignKey({ name: 'purchase_bill_line_bill_fk', columns: [t.orgId, t.propertyId, t.billId], foreignColumns: [purchaseBill.orgId, purchaseBill.propertyId, purchaseBill.id] }),
    foreignKey({ name: 'purchase_bill_line_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    index('purchase_bill_line_account_idx').on(t.accountId),
    check('purchase_bill_line_no', sql`${t.lineNo} between 1 and 100`),
    check('purchase_bill_line_description', sql`length(trim(${t.description})) between 1 and 200`),
    check('purchase_bill_line_amounts', sql`${t.quantityMilli} > 0 and ${t.unitPriceMinor} >= 0 and ${t.amountMinor} > 0 and ${t.vatMinor} >= 0`),
  ],
);

/**
 * Money paid to a vendor, allocated in full to its open bills (`ap_allocation`). `amount_minor` is what it
 * settles; `tds_minor` of it is withheld for the tax office, so the vendor receives amount − TDS.
 * Journaled when it is recorded: Dr Accounts payable, Cr the method's account and TDS payable.
 * **Append-only.**
 */
export const vendorPayment = pgTable(
  'vendor_payment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    vendorId: uuid('vendor_id').notNull(),
    method: paymentMethodEnum('method').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    tdsTypeId: uuid('tds_type_id'),
    /** What the TDS was worked out on (usually the bills' amount before VAT). */
    tdsBaseMinor: bigint('tds_base_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    tdsMinor: bigint('tds_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    currency: text('currency').notNull(),
    reference: text('reference'),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'vendor_payment_vendor_fk', columns: [t.orgId, t.propertyId, t.vendorId], foreignColumns: [vendor.orgId, vendor.propertyId, vendor.id] }),
    foreignKey({ name: 'vendor_payment_tds_fk', columns: [t.orgId, t.propertyId, t.tdsTypeId], foreignColumns: [tdsType.orgId, tdsType.propertyId, tdsType.id] }),
    foreignKey({ name: 'vendor_payment_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('vendor_payment_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('vendor_payment_vendor_idx').on(t.vendorId, t.businessDate),
    index('vendor_payment_property_date_idx').on(t.propertyId, t.businessDate),
    check('vendor_payment_amount', sql`${t.amountMinor} > 0`),
    check('vendor_payment_method', sql`${t.method} in ('cash', 'bank', 'other')`),
    check('vendor_payment_tds', sql`${t.tdsMinor} >= 0 and ${t.tdsMinor} < ${t.amountMinor} and ${t.tdsBaseMinor} >= 0 and ${t.tdsBaseMinor} <= ${t.amountMinor} and (${t.tdsTypeId} is null) = (${t.tdsMinor} = 0)`),
    check('vendor_payment_reference', sql`${t.reference} is null or length(trim(${t.reference})) between 1 and 100`),
  ],
);

/** How much of a payment went to one bill. **Append-only. */
export const apAllocation = pgTable(
  'ap_allocation',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    billId: uuid('bill_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.paymentId, t.billId] }),
    foreignKey({ name: 'ap_allocation_payment_fk', columns: [t.orgId, t.propertyId, t.paymentId], foreignColumns: [vendorPayment.orgId, vendorPayment.propertyId, vendorPayment.id] }),
    foreignKey({ name: 'ap_allocation_bill_fk', columns: [t.orgId, t.propertyId, t.billId], foreignColumns: [purchaseBill.orgId, purchaseBill.propertyId, purchaseBill.id] }),
    index('ap_allocation_bill_idx').on(t.billId),
    check('ap_allocation_amount', sql`${t.amountMinor} > 0`),
  ],
);

/**
 * A vendor's credit note against one bill (goods returned, a price corrected): an amount before VAT on an
 * account and its VAT. Journaled when it is recorded: Dr Accounts payable, Cr the account and Input VAT.
 * **Append-only.**
 */
export const vendorCredit = pgTable(
  'vendor_credit',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    billId: uuid('bill_id').notNull(),
    accountId: uuid('account_id').notNull(),
    /** The vendor's credit note number, if it has one. */
    creditNumber: text('credit_number'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'bigint' }).notNull(),
    reason: text('reason').notNull(),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'vendor_credit_bill_fk', columns: [t.orgId, t.propertyId, t.billId], foreignColumns: [purchaseBill.orgId, purchaseBill.propertyId, purchaseBill.id] }),
    foreignKey({ name: 'vendor_credit_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    foreignKey({ name: 'vendor_credit_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('vendor_credit_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('vendor_credit_bill_idx').on(t.billId),
    check('vendor_credit_amounts', sql`${t.amountMinor} > 0 and ${t.vatMinor} >= 0`),
    check('vendor_credit_number', sql`${t.creditNumber} is null or length(trim(${t.creditNumber})) between 1 and 40`),
    check('vendor_credit_reason', sql`length(trim(${t.reason})) between 3 and 300`),
  ],
);

/**
 * A bill entered by mistake and never paid or credited, cancelled with a reason: its journal entry is
 * reversed (the reversal's `reverses_entry_id` is the bill's entry). One per bill. **Append-only.**
 */
export const billCancellation = pgTable(
  'bill_cancellation',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    billId: uuid('bill_id').primaryKey(),
    reason: text('reason').notNull(),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'bill_cancellation_bill_fk', columns: [t.orgId, t.propertyId, t.billId], foreignColumns: [purchaseBill.orgId, purchaseBill.propertyId, purchaseBill.id] }),
    foreignKey({ name: 'bill_cancellation_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    check('bill_cancellation_reason', sql`length(trim(${t.reason})) between 3 and 300`),
  ],
);
