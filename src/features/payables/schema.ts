// Payables tables (accounts payable; ARCHITECTURE §7.15, ADR-043, Unit 15.1). Imported by drizzle-kit
// through src/models/Schema.ts, so only relative or package imports here.
//
// The mirror of the city ledger (ADR-035): a vendor is owed the hotel's purchase bills. Payments are
// allocated to bills, credit notes reduce one bill, and an unpaid bill can be cancelled; nothing is edited
// or deleted. A bill's open amount is total − Σ allocations − Σ credits − (its total, once cancelled).
// Every bill, payment, credit and cancellation is journaled when it is recorded.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account, expenseCategory, journalEntry, tdsType } from '../accounting/schema';
import { event } from '../events/schema';
import { paymentMethodEnum } from '../folio/schema';
import { stockItem, store } from '../stores/schema';
import { businessDay, property } from '../tenancy/schema';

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

/** The property's payables settings (Unit 15.2). No row: the market's defaults. */
export const payablesSetting = pgTable(
  'payables_setting',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').primaryKey(),
    /** Expenses above this wait for someone with `expense.approve`. */
    expenseApprovalLimitMinor: bigint('expense_approval_limit_minor', { mode: 'bigint' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('payables_setting_limit', sql`${t.expenseApprovalLimitMinor} >= 0`),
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
    /** A photo or PDF of the paper bill (Unit 15.2): a storage reference of kind `receipt`. */
    attachmentKey: text('attachment_key'),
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
    /** The expense category the line was entered under (Unit 15.2); its account is `account_id`. */
    expenseCategoryId: uuid('expense_category_id'),
    /** A stock item received into a store (Unit 15.4): its account is then Inventory. */
    stockItemId: uuid('stock_item_id'),
    storeId: uuid('store_id'),
    /** The event the cost belongs to (Unit 15.6): decoration, flowers, hired equipment. Not a stock line. */
    eventId: uuid('event_id'),
  },
  t => [
    primaryKey({ columns: [t.billId, t.lineNo] }),
    foreignKey({ name: 'purchase_bill_line_item_fk', columns: [t.orgId, t.propertyId, t.stockItemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    foreignKey({ name: 'purchase_bill_line_store_fk', columns: [t.orgId, t.propertyId, t.storeId], foreignColumns: [store.orgId, store.propertyId, store.id] }),
    check('purchase_bill_line_stock', sql`(${t.stockItemId} is null) = (${t.storeId} is null) and (${t.stockItemId} is null or ${t.expenseCategoryId} is null)`),
    foreignKey({ name: 'purchase_bill_line_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }),
    index('purchase_bill_line_event_idx').on(t.eventId).where(sql`${t.eventId} is not null`),
    check('purchase_bill_line_event', sql`${t.eventId} is null or ${t.stockItemId} is null`),
    foreignKey({ name: 'purchase_bill_line_category_fk', columns: [t.orgId, t.propertyId, t.expenseCategoryId], foreignColumns: [expenseCategory.orgId, expenseCategory.propertyId, expenseCategory.id] }),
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

/**
 * Money spent on the spot (Unit 15.2, FR-28.2): a total paid, the input VAT in it (a VAT bill with the
 * payee's tax ID), a category and how it was paid. Up to the property's limit, or recorded by someone who
 * may approve, it is journaled at once (`journal_entry_id`): Dr the category's account and Input VAT, Cr the
 * method's account. Above it, it waits (`needs_approval`, no journal) for an `expense_decision`.
 * **Append-only**: corrected by an `expense_reversal`.
 */
export const expense = pgTable(
  'expense',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    categoryId: uuid('category_id').notNull(),
    /** The category's account when it was recorded: what it is journaled to. */
    accountId: uuid('account_id').notNull(),
    totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
    vatMinor: bigint('vat_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    method: paymentMethodEnum('method').notNull(),
    /** What it was for ("Meat for dinner"): required on new expenses, absent on those recorded before it. */
    description: text('description'),
    vendorId: uuid('vendor_id'),
    payee: text('payee'),
    payeeTaxId: text('payee_tax_id'),
    reference: text('reference'),
    note: text('note'),
    receiptKey: text('receipt_key'),
    /** The event the cost belongs to (Unit 15.6). */
    eventId: uuid('event_id'),
    businessDate: date('business_date').notNull(),
    needsApproval: boolean('needs_approval').notNull(),
    journalEntryId: uuid('journal_entry_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'expense_category_fk', columns: [t.orgId, t.propertyId, t.categoryId], foreignColumns: [expenseCategory.orgId, expenseCategory.propertyId, expenseCategory.id] }),
    foreignKey({ name: 'expense_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    foreignKey({ name: 'expense_vendor_fk', columns: [t.orgId, t.propertyId, t.vendorId], foreignColumns: [vendor.orgId, vendor.propertyId, vendor.id] }),
    foreignKey({ name: 'expense_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }),
    index('expense_event_idx').on(t.eventId).where(sql`${t.eventId} is not null`),
    foreignKey({ name: 'expense_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('expense_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('expense_property_date_idx').on(t.propertyId, t.businessDate),
    index('expense_pending_idx').on(t.propertyId).where(sql`${t.needsApproval}`),
    check('expense_amounts', sql`${t.totalMinor} > 0 and ${t.vatMinor} >= 0 and ${t.vatMinor} < ${t.totalMinor}`),
    check('expense_method', sql`${t.method} in ('cash', 'bank', 'other')`),
    check('expense_journal', sql`${t.needsApproval} = (${t.journalEntryId} is null)`),
    check('expense_payee', sql`${t.payee} is null or length(trim(${t.payee})) between 1 and 120`),
    check('expense_description', sql`${t.description} is null or length(trim(${t.description})) between 1 and 120`),
    check('expense_tax_id', sql`${t.payeeTaxId} is null or ${t.payeeTaxId} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'`),
    check('expense_vat_payee', sql`${t.vatMinor} = 0 or ${t.payeeTaxId} is not null or ${t.vendorId} is not null`),
    check('expense_reference', sql`${t.reference} is null or length(trim(${t.reference})) between 1 and 100`),
    check('expense_note', sql`${t.note} is null or length(trim(${t.note})) between 1 and 300`),
  ],
);

/**
 * Someone with `expense.approve` approved a waiting expense (journaled then, on that business date) or
 * rejected it with a reason (never journaled). One per expense. **Append-only.**
 */
export const expenseDecision = pgTable(
  'expense_decision',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    expenseId: uuid('expense_id').primaryKey(),
    approved: boolean('approved').notNull(),
    reason: text('reason'),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id'),
    decidedBy: text('decided_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'expense_decision_expense_fk', columns: [t.orgId, t.propertyId, t.expenseId], foreignColumns: [expense.orgId, expense.propertyId, expense.id] }),
    foreignKey({ name: 'expense_decision_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    check('expense_decision_journal', sql`${t.approved} = (${t.journalEntryId} is not null)`),
    check('expense_decision_reason', sql`(${t.approved} or ${t.reason} is not null) and (${t.reason} is null or length(trim(${t.reason})) between 3 and 300)`),
  ],
);

/** A journaled expense undone with a reason: its entry reversed on the business date. One per expense. **Append-only. */
export const expenseReversal = pgTable(
  'expense_reversal',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    expenseId: uuid('expense_id').primaryKey(),
    reason: text('reason').notNull(),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'expense_reversal_expense_fk', columns: [t.orgId, t.propertyId, t.expenseId], foreignColumns: [expense.orgId, expense.propertyId, expense.id] }),
    foreignKey({ name: 'expense_reversal_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    check('expense_reversal_reason', sql`length(trim(${t.reason})) between 3 and 300`),
  ],
);

export const cashTransferDirectionEnum = pgEnum('cash_transfer_direction', ['deposit', 'withdrawal']);

/**
 * Cash taken from the drawer to the bank (a deposit) or brought from the bank (a withdrawal) (Unit 15.3,
 * FR-28.3). Journaled when recorded between Cash on hand and Bank. **Append-only.**
 */
export const cashTransfer = pgTable(
  'cash_transfer',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    direction: cashTransferDirectionEnum('direction').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    /** The deposit slip or cheque number. */
    reference: text('reference'),
    note: text('note'),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'cash_transfer_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('cash_transfer_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('cash_transfer_property_date_idx').on(t.propertyId, t.businessDate),
    check('cash_transfer_amount', sql`${t.amountMinor} > 0`),
  ],
);

/** One line of a count by note: a note's value in minor units and how many there are. */
export type CashNoteCount = { valueMinor: string; quantity: number };

/**
 * The drawer counted, once a business date (Unit 15.3, FR-28.3). It keeps how the expected amount was made:
 * the last count's counted amount (`opening`), cash in and out and banked since that count, so the night
 * audit report reads it as it was. The first count of a property is its opening count: it sets the starting
 * cash, with nothing expected and no difference. A difference needs a reason and is journaled to Cash over
 * and short. **Append-only.**
 */
export const cashCount = pgTable(
  'cash_count',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    businessDate: date('business_date').notNull(),
    /** The count before this one; null for the opening count. */
    previousCountId: uuid('previous_count_id'),
    openingMinor: bigint('opening_minor', { mode: 'bigint' }).notNull(),
    cashInMinor: bigint('cash_in_minor', { mode: 'bigint' }).notNull(),
    cashOutMinor: bigint('cash_out_minor', { mode: 'bigint' }).notNull(),
    /** Deposits less withdrawals since the last count; negative when more came from the bank. */
    bankedMinor: bigint('banked_minor', { mode: 'bigint' }).notNull(),
    expectedMinor: bigint('expected_minor', { mode: 'bigint' }).notNull(),
    countedMinor: bigint('counted_minor', { mode: 'bigint' }).notNull(),
    differenceMinor: bigint('difference_minor', { mode: 'bigint' }).notNull(),
    /** The count by note, when it was counted that way; coins are counted as one amount. */
    notes: jsonb('notes').$type<CashNoteCount[]>(),
    coinsMinor: bigint('coins_minor', { mode: 'bigint' }),
    reason: text('reason'),
    journalEntryId: uuid('journal_entry_id'),
    countedBy: text('counted_by').notNull(),
    countedAt: timestamp('counted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'cash_count_day_fk', columns: [t.propertyId, t.businessDate], foreignColumns: [businessDay.propertyId, businessDay.businessDate] }),
    foreignKey({ name: 'cash_count_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    foreignKey({ name: 'cash_count_previous_fk', columns: [t.orgId, t.propertyId, t.previousCountId], foreignColumns: [t.orgId, t.propertyId, t.id] }),
    unique('cash_count_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('cash_count_one_per_day').on(t.propertyId, t.businessDate),
    // Each count follows one count at most, so two can't both claim to follow the same one
    uniqueIndex('cash_count_previous_unique').on(t.previousCountId).where(sql`${t.previousCountId} is not null`),
    check('cash_count_sums', sql`(${t.previousCountId} is null or ${t.expectedMinor} = ${t.openingMinor} + ${t.cashInMinor} - ${t.cashOutMinor} - ${t.bankedMinor}) and ${t.differenceMinor} = ${t.countedMinor} - ${t.expectedMinor}`),
    check('cash_count_amounts', sql`${t.countedMinor} >= 0 and ${t.cashInMinor} >= 0 and ${t.cashOutMinor} >= 0 and (${t.coinsMinor} is null or ${t.coinsMinor} >= 0)`),
    check('cash_count_opening', sql`${t.previousCountId} is not null or (${t.openingMinor} = 0 and ${t.cashInMinor} = 0 and ${t.cashOutMinor} = 0 and ${t.bankedMinor} = 0 and ${t.expectedMinor} = ${t.countedMinor})`),
    check('cash_count_difference', sql`(${t.differenceMinor} = 0) = (${t.journalEntryId} is null) and (${t.differenceMinor} = 0 or ${t.reason} is not null) and (${t.reason} is null or length(trim(${t.reason})) between 3 and 300)`),
  ],
);
