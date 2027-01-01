// Accounting setup tables (ARCHITECTURE §6.3 "Finance", ADR-010, Unit 4.1). Imported by drizzle-kit
// through src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

export const accountTypeEnum = pgEnum('account_type', ['asset', 'liability', 'equity', 'revenue', 'expense']);
/** Accounts the posting, payment and night-audit code look up by role, not by code (one per property). */
export const accountSystemKeyEnum = pgEnum('account_system_key', ['guest_ledger', 'city_ledger', 'advance_deposits', 'cash', 'bank', 'card_clearing', 'wallet_clearing', 'rounding']);
export const chargeCategoryEnum = pgEnum('charge_category', ['room', 'fnb', 'misc', 'service_charge', 'tax', 'payment']);
/**
 * Charge codes the system posts itself: night audit posts room nights to `room`, the cancellation job
 * posts fees to `cancellation_fee` (Unit 4.2); closing an event posts hall hire, packages and extras to the
 * `event_*` codes, and a late cancellation its fee (Unit 14.3). Text with a CHECK rather than an enum, so a new role can be
 * added and used in one migration.
 */
export const CHARGE_SYSTEM_KEYS = ['room', 'cancellation_fee', 'event_hall', 'event_package', 'event_extra', 'event_cancellation_fee'] as const;
export const taxKindEnum = pgEnum('tax_kind', ['percent', 'fixed_per_night', 'fixed_per_person']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
};

/** The property's chart of accounts (FR-12.2). Seeded on creation; deactivated, never deleted. */
export const account = pgTable(
  'account',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    type: accountTypeEnum('type').notNull(),
    systemKey: accountSystemKeyEnum('system_key'),
    isActive: boolean('is_active').default(true).notNull(),
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('account_property_code_unique').on(t.propertyId, t.code),
    unique('account_property_system_key_unique').on(t.propertyId, t.systemKey),
    unique('account_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    check('account_code', sql`${t.code} ~ '^[0-9A-Z][0-9A-Z.-]{0,15}$'`),
    check('account_name', sql`length(trim(${t.name})) between 2 and 80`),
    // A role account can't be switched off: postings depend on it
    check('account_system_active', sql`${t.systemKey} is null or ${t.isActive}`),
  ],
);

/** What can be charged (FR-10.2): a code, its category and the revenue account it posts to. */
export const chargeCode = pgTable(
  'charge_code',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    category: chargeCategoryEnum('category').notNull(),
    revenueAccountId: uuid('revenue_account_id').notNull(),
    systemKey: text('system_key', { enum: CHARGE_SYSTEM_KEYS }),
    isActive: boolean('is_active').default(true).notNull(),
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'charge_code_account_fk', columns: [t.orgId, t.propertyId, t.revenueAccountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    unique('charge_code_property_code_unique').on(t.propertyId, t.code),
    unique('charge_code_property_system_key_unique').on(t.propertyId, t.systemKey),
    unique('charge_code_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    check('charge_code_code', sql`${t.code} ~ '^[A-Z][A-Z0-9_]{0,11}$'`),
    check('charge_code_name', sql`length(trim(${t.name})) between 2 and 80`),
    check('charge_code_system_active', sql`${t.systemKey} is null or ${t.isActive}`),
    check('charge_code_system_key', sql`${t.systemKey} in ('room', 'cancellation_fee', 'event_hall', 'event_package', 'event_extra', 'event_cancellation_fee')`),
  ],
);

/**
 * A tax (FR-12.1). Each row is one version of a code over [valid_from, valid_to); a rate change ends the
 * current version and starts a new one. Versions of a code never overlap (EXCLUDE in the custom
 * migration). Postings will reference the version they used.
 */
export const taxCode = pgTable(
  'tax_code',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    kind: taxKindEnum('kind').notNull(),
    rateBps: integer('rate_bps'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }),
    inclusive: boolean('inclusive').default(false).notNull(),
    compoundOrder: smallint('compound_order').default(1).notNull(),
    /** The liability the tax is owed to (VAT payable, service charge payable). */
    accountId: uuid('account_id').notNull(),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'tax_code_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    unique('tax_code_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    check('tax_code_code', sql`${t.code} ~ '^[A-Z][A-Z0-9_]{0,11}$'`),
    check('tax_code_name', sql`length(trim(${t.name})) between 2 and 80`),
    check('tax_code_amount', sql`(${t.kind} = 'percent' and ${t.rateBps} between 1 and 10000 and ${t.amountMinor} is null) or (${t.kind} <> 'percent' and ${t.amountMinor} > 0 and ${t.rateBps} is null)`),
    check('tax_code_order', sql`${t.compoundOrder} between 1 and 9`),
    check('tax_code_validity', sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validTo} > ${t.validFrom}`),
  ],
);

/**
 * Which taxes a charge code carries (ADR-010), optionally only within a slab of the price per night
 * [slab_min, slab_max). A charge code's slabs for one tax code never overlap (EXCLUDE in the custom
 * migration). Configuration, not ledger: a link can be removed.
 */
export const taxRule = pgTable(
  'tax_rule',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    chargeCodeId: uuid('charge_code_id').notNull(),
    taxCodeId: uuid('tax_code_id').notNull(),
    slabMinMinor: bigint('slab_min_minor', { mode: 'bigint' }),
    slabMaxMinor: bigint('slab_max_minor', { mode: 'bigint' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'tax_rule_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    foreignKey({ name: 'tax_rule_tax_code_fk', columns: [t.orgId, t.propertyId, t.taxCodeId], foreignColumns: [taxCode.orgId, taxCode.propertyId, taxCode.id] }),
    check('tax_rule_slab', sql`(${t.slabMinMinor} is null or ${t.slabMinMinor} >= 0) and (${t.slabMinMinor} is null or ${t.slabMaxMinor} is null or ${t.slabMaxMinor} > ${t.slabMinMinor})`),
  ],
);

/**
 * `city_ledger` (Unit 11.3): a company account's payment or write-off, journaled when it is recorded.
 * `payables` (Unit 15.1): a vendor's bill, payment, credit note or cancellation, the same way.
 */
export const journalSourceEnum = pgEnum('journal_source', ['folio_postings', 'city_ledger', 'payables', 'expense', 'cash', 'stores']);

/**
 * What money is spent on, in the staff's words (Unit 15.2, FR-28.2): a name, its Nepali name and the
 * expense account it is journaled to. Seeded by market; edited by `accounting.manage`; switched off, never
 * deleted.
 */
export const expenseCategory = pgTable(
  'expense_category',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    accountId: uuid('account_id').notNull(),
    sortOrder: smallint('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'expense_category_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    unique('expense_category_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('expense_category_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('expense_category_name', sql`length(trim(${t.name})) between 2 and 60 and (${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 60)`),
    check('expense_category_sort', sql`${t.sortOrder} between 0 and 999`),
  ],
);

/**
 * A kind of tax withheld from vendor payments (TDS in Nepal and India): a rate and the liability it is owed
 * to the tax office on. Data, not code: the accountant confirms and changes the rates (Unit 15.1). Seeded
 * with the chart of accounts for Nepal. Switched off, never deleted.
 */
export const tdsType = pgTable(
  'tds_type',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    rateBps: smallint('rate_bps').notNull(),
    accountId: uuid('account_id').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'tds_type_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    unique('tds_type_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('tds_type_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('tds_type_name', sql`length(trim(${t.name})) between 2 and 80`),
    check('tds_type_rate', sql`${t.rateBps} between 1 and 5000`),
  ],
);

/**
 * A balanced journal entry (FR-12.3, ADR-008, Unit 4.7). **Append-only**. Its lines' debits equal their
 * credits: a deferred constraint trigger checks it at COMMIT, so an unbalanced entry never commits. One
 * entry per journal run and business date, summarizing that day's folio postings by account.
 */
export const journalEntry = pgTable(
  'journal_entry',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    businessDate: date('business_date').notNull(),
    source: journalSourceEnum('source').notNull(),
    memo: text('memo').notNull(),
    reversesEntryId: uuid('reverses_entry_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'journal_entry_reverses_fk', columns: [t.reversesEntryId], foreignColumns: [t.id] }),
    unique('journal_entry_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('journal_entry_reverses_unique').on(t.reversesEntryId),
    index('journal_entry_property_date_idx').on(t.propertyId, t.businessDate),
    check('journal_entry_memo', sql`length(trim(${t.memo})) between 1 and 200`),
  ],
);

/** One side of an entry on one account: a debit or a credit, never both (ADR-009 minor units). */
export const journalLine = pgTable(
  'journal_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    entryId: uuid('entry_id').notNull(),
    accountId: uuid('account_id').notNull(),
    debitMinor: bigint('debit_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    creditMinor: bigint('credit_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
  },
  t => [
    foreignKey({ name: 'journal_line_entry_fk', columns: [t.orgId, t.propertyId, t.entryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    foreignKey({ name: 'journal_line_account_fk', columns: [t.orgId, t.propertyId, t.accountId], foreignColumns: [account.orgId, account.propertyId, account.id] }),
    index('journal_line_entry_idx').on(t.entryId),
    index('journal_line_account_idx').on(t.accountId),
    check('journal_line_side', sql`${t.debitMinor} >= 0 and ${t.creditMinor} >= 0 and (${t.debitMinor} = 0) <> (${t.creditMinor} = 0)`),
  ],
);
