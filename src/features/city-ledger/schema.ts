// City ledger tables (accounts receivable; ARCHITECTURE §7.8, ADR-035, Unit 11.3). Imported by drizzle-kit
// through src/models/Schema.ts, so only relative or package imports here.
//
// A company account owes the hotel for stays billed to it. Every amount it owes is an open item, made when
// a folio window's balance is transferred to the city ledger. Payments are allocated to items and
// write-offs close them; nothing is edited or deleted. An item's open amount is
// amount − Σ allocations − Σ write-offs. The FK from `folio.company_account_id` is in the custom migration,
// because the folio schema can't import this one (this one imports it).
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { account, journalEntry } from '../accounting/schema';
import { folio, folioPosting, paymentMethodEnum } from '../folio/schema';
import { property } from '../tenancy/schema';

/**
 * `ota`: an online travel agent whose prepaid stays settle here (Unit 9.4), found or made by its name.
 * `agency`: a travel agent that books through the partner portal (Unit 12.2) and earns `commission_bps` of
 * the room revenue it books.
 */
export const companyAccountKindEnum = pgEnum('company_account_kind', ['company', 'ota', 'agency']);

/**
 * A company or OTA billed on account. `credit_limit_minor` null is no limit; `payment_terms_days` sets
 * each item's due date. Switched off, never deleted.
 */
export const companyAccount = pgTable(
  'company_account',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    kind: companyAccountKindEnum('kind').default('company').notNull(),
    name: text('name').notNull(),
    /** In the property's market format (PAN, GSTIN or other), checked by the service. */
    taxId: text('tax_id'),
    /** Where statements go. */
    email: text('email'),
    address: text('address'),
    contactName: text('contact_name'),
    creditLimitMinor: bigint('credit_limit_minor', { mode: 'bigint' }),
    paymentTermsDays: smallint('payment_terms_days').default(30).notNull(),
    /** An agency's commission on room revenue before tax, in basis points (Unit 12.2); 0 for anyone else. */
    commissionBps: smallint('commission_bps').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('company_account_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('company_account_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('company_account_name', sql`length(trim(${t.name})) between 2 and 120`),
    check('company_account_tax_id', sql`${t.taxId} is null or ${t.taxId} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$'`),
    check('company_account_email', sql`${t.email} is null or ${t.email} ~ '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`),
    check('company_account_credit_limit', sql`${t.creditLimitMinor} is null or ${t.creditLimitMinor} >= 0`),
    check('company_account_terms', sql`${t.paymentTermsDays} between 0 and 365`),
    check('company_account_commission', sql`${t.commissionBps} between 0 and 5000 and (${t.kind}::text = 'agency' or ${t.commissionBps} = 0)`),
  ],
);

/**
 * What a company account owes for one folio window: made by the `transfer` posting that moved the window's
 * balance to the city ledger (one item per posting). **Append-only.**
 */
export const arItem = pgTable(
  'ar_item',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    companyAccountId: uuid('company_account_id').notNull(),
    folioId: uuid('folio_id').notNull(),
    postingId: uuid('posting_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    businessDate: date('business_date').notNull(),
    dueDate: date('due_date').notNull(),
    /**
     * What an agency keeps of this item (Unit 12.2): its commission on the window's room revenue before tax,
     * credited on the statement and written off to Commissions once the rest is paid. 0 for anyone else.
     */
    commissionMinor: bigint('commission_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    /** The window's payee and invoice numbers, as the statement prints them. */
    description: text('description').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'ar_item_account_fk', columns: [t.orgId, t.propertyId, t.companyAccountId], foreignColumns: [companyAccount.orgId, companyAccount.propertyId, companyAccount.id] }),
    foreignKey({ name: 'ar_item_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'ar_item_posting_fk', columns: [t.postingId], foreignColumns: [folioPosting.id] }),
    unique('ar_item_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('ar_item_posting_unique').on(t.postingId),
    index('ar_item_account_idx').on(t.companyAccountId, t.businessDate),
    check('ar_item_amount', sql`${t.amountMinor} > 0`),
    check('ar_item_commission', sql`${t.commissionMinor} >= 0 and ${t.commissionMinor} <= ${t.amountMinor}`),
    check('ar_item_due', sql`${t.dueDate} >= ${t.businessDate}`),
    check('ar_item_description', sql`length(trim(${t.description})) between 1 and 300`),
  ],
);

/**
 * Money a company account paid, allocated in full to its open items (`ar_allocation`). Journaled when it
 * is recorded: Dr the method's account, Cr City ledger. **Append-only.**
 */
export const arPayment = pgTable(
  'ar_payment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    companyAccountId: uuid('company_account_id').notNull(),
    method: paymentMethodEnum('method').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    reference: text('reference'),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'ar_payment_account_fk', columns: [t.orgId, t.propertyId, t.companyAccountId], foreignColumns: [companyAccount.orgId, companyAccount.propertyId, companyAccount.id] }),
    foreignKey({ name: 'ar_payment_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('ar_payment_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('ar_payment_account_idx').on(t.companyAccountId, t.businessDate),
    check('ar_payment_amount', sql`${t.amountMinor} > 0`),
    check('ar_payment_method', sql`${t.method} in ('cash', 'card_terminal', 'bank', 'other')`),
  ],
);

/** How much of a payment went to one item. **Append-only. */
export const arAllocation = pgTable(
  'ar_allocation',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    paymentId: uuid('payment_id').notNull(),
    itemId: uuid('item_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.paymentId, t.itemId] }),
    foreignKey({ name: 'ar_allocation_payment_fk', columns: [t.orgId, t.propertyId, t.paymentId], foreignColumns: [arPayment.orgId, arPayment.propertyId, arPayment.id] }),
    foreignKey({ name: 'ar_allocation_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [arItem.orgId, arItem.propertyId, arItem.id] }),
    index('ar_allocation_item_idx').on(t.itemId),
    check('ar_allocation_amount', sql`${t.amountMinor} > 0`),
  ],
);

/**
 * Part or all of an item that won't be collected, charged to an expense account the accountant picks (bad
 * debts, an OTA's commission). Journaled when it is recorded: Dr that account, Cr City ledger. **Append-only.**
 */
export const arWriteOff = pgTable(
  'ar_write_off',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    itemId: uuid('item_id').notNull(),
    accountId: uuid('account_id').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    reason: text('reason').notNull(),
    /** An agency's commission, written off by itself once the rest of the item was paid (Unit 12.2). */
    commission: boolean('commission').default(false).notNull(),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'ar_write_off_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [arItem.orgId, arItem.propertyId, arItem.id] }),
    foreignKey({ name: 'ar_write_off_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    foreignKey({ name: 'ar_write_off_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    index('ar_write_off_item_idx').on(t.itemId),
    check('ar_write_off_amount', sql`${t.amountMinor} > 0`),
    check('ar_write_off_reason', sql`length(trim(${t.reason})) between 3 and 300`),
  ],
);
