// Folio tables (ARCHITECTURE §6.3 "Finance"). Unit 2.2 created window 1 of each reservation; Unit 4.2 adds
// postings, more windows and house accounts; routing and transfers arrive with Unit 4.3. Imported by
// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, numeric, pgEnum, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { chargeCategoryEnum, chargeCode, journalEntry, taxCode } from '../accounting/schema';
import { property } from '../tenancy/schema';

export const folioStatusEnum = pgEnum('folio_status', ['open', 'settled', 'closed']);
export const payeeTypeEnum = pgEnum('payee_type', ['guest', 'company']);

/**
 * A bill. `reservation_id` null is a house or walk-in account (Unit 4.2). Window 1 belongs to the guest;
 * extra windows (company, split billing) arrive with Unit 4.3. The FK to reservation is in the custom
 * migration, because the reservation schema imports this feature's index, not the other way round.
 */
export const folio = pgTable(
  'folio',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    reservationId: uuid('reservation_id'),
    windowNo: smallint('window_no').default(1).notNull(),
    payeeType: payeeTypeEnum('payee_type').default('guest').notNull(),
    payeeName: text('payee_name').notNull(),
    payeePan: text('payee_pan'),
    status: folioStatusEnum('status').default('open').notNull(),
    /**
     * The city ledger account this window is billed to (Unit 11.3): its balance moves there at check-out.
     * The FK to company_account is in the custom migration (that schema imports this one).
     */
    companyAccountId: uuid('company_account_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('folio_org_id_id_unique').on(t.orgId, t.id),
    unique('folio_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    // Target of routing_rule's FK: a rule only routes to a window of its own reservation
    unique('folio_reservation_id_unique').on(t.orgId, t.propertyId, t.reservationId, t.id),
    unique('folio_reservation_window_unique').on(t.reservationId, t.windowNo),
    check('folio_window_no', sql`${t.windowNo} between 1 and 9`),
  ],
);

export const postingKindEnum = pgEnum('posting_kind', ['charge', 'tax', 'payment', 'refund', 'adjustment', 'transfer']);
/** `city_ledger` (Unit 11.3): a window's balance moved to a company account, as one `transfer` posting. */
export const postingSourceEnum = pgEnum('posting_source', ['manual', 'night_audit', 'payment', 'transfer', 'import', 'cancellation', 'restaurant', 'city_ledger', 'event']);

/**
 * One line on a folio (ADR-008, FR-10.2, FR-10.5). **Append-only**: a trigger refuses UPDATE and DELETE
 * except setting `journal_entry_id` once (night audit), and `stayflo_app` has no UPDATE or DELETE grant
 * beyond that column. A trigger also requires `business_date` = the property's current business date.
 * `amount_minor` is signed: + is owed by the guest, − is credit. The balance is Σ amount_minor, never stored.
 *
 * A charge is one `charge` row (its net amount) and one `tax` row per tax, each pointing at the charge
 * through `parent_posting_id`. A correction is a reversal: a negated copy pointing at the original through
 * `reverses_posting_id` (unique, so once only), with a reason.
 */
export const folioPosting = pgTable(
  'folio_posting',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    folioId: uuid('folio_id').notNull(),
    businessDate: date('business_date').notNull(),
    kind: postingKindEnum('kind').notNull(),
    chargeCodeId: uuid('charge_code_id'),
    taxCodeId: uuid('tax_code_id'),
    parentPostingId: uuid('parent_posting_id'),
    quantity: integer('quantity').default(1).notNull(),
    /** The price as entered, per unit: including taxes when `tax_inclusive`. */
    unitAmountMinor: bigint('unit_amount_minor', { mode: 'bigint' }).notNull(),
    /** A charge's net amount (taxes are their own rows), a tax's amount; signed. */
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    taxInclusive: boolean('tax_inclusive').default(false).notNull(),
    currency: text('currency').notNull(),
    description: text('description').notNull(),
    reversesPostingId: uuid('reverses_posting_id'),
    reason: text('reason'),
    source: postingSourceEnum('source').default('manual').notNull(),
    sourceRef: text('source_ref'),
    journalEntryId: uuid('journal_entry_id'),
    /** Both sides of one transfer (Unit 4.3): the lines moved out of one folio and into another. */
    transferId: uuid('transfer_id'),
    /** On a line moved **out** of a folio: the line it moves off. Unique, so a line moves once. */
    movesPostingId: uuid('moves_posting_id'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'folio_posting_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'folio_posting_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    foreignKey({ name: 'folio_posting_tax_code_fk', columns: [t.orgId, t.propertyId, t.taxCodeId], foreignColumns: [taxCode.orgId, taxCode.propertyId, taxCode.id] }),
    foreignKey({ name: 'folio_posting_parent_fk', columns: [t.parentPostingId], foreignColumns: [t.id] }),
    foreignKey({ name: 'folio_posting_reverses_fk', columns: [t.reversesPostingId], foreignColumns: [t.id] }),
    foreignKey({ name: 'folio_posting_moves_fk', columns: [t.movesPostingId], foreignColumns: [t.id] }),
    foreignKey({ name: 'folio_posting_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    index('folio_posting_unjournaled_idx').on(t.propertyId, t.businessDate).where(sql`${t.journalEntryId} is null`),
    unique('folio_posting_moves_unique').on(t.movesPostingId),
    index('folio_posting_transfer_idx').on(t.transferId).where(sql`${t.transferId} is not null`),
    check('folio_posting_transfer', sql`(${t.movesPostingId} is null or ${t.transferId} is not null) and (${t.transferId} is null) = (${t.source} <> 'transfer')`),
    // Reverse once
    unique('folio_posting_reverses_unique').on(t.reversesPostingId),
    // Postings made by the system once per event (a cancellation fee, a night's room charge, a payment)
    uniqueIndex('folio_posting_source_unique').on(t.source, t.sourceRef).where(sql`${t.source} in ('night_audit', 'payment', 'cancellation') and ${t.parentPostingId} is null and ${t.reversesPostingId} is null`),
    // A delivered kitchen order posts each charge code once (Unit 5.7). Keyed on the `kot:` source ref rather
    // than `source = 'restaurant'`, which a migration can't use in the transaction that adds the value.
    uniqueIndex('folio_posting_restaurant_unique').on(t.sourceRef).where(sql`${t.sourceRef} like 'kot:%' and ${t.parentPostingId} is null and ${t.reversesPostingId} is null`),
    // A closed event posts each item once, and a late cancellation its fee once (Unit 14.3)
    uniqueIndex('folio_posting_event_unique').on(t.sourceRef).where(sql`${t.sourceRef} like 'event:%' and ${t.parentPostingId} is null and ${t.reversesPostingId} is null`),
    index('folio_posting_folio_idx').on(t.folioId),
    index('folio_posting_property_date_idx').on(t.propertyId, t.businessDate),
    check('folio_posting_quantity', sql`${t.quantity} <> 0`),
    check('folio_posting_description', sql`length(trim(${t.description})) between 1 and 200`),
    check('folio_posting_tax', sql`(${t.kind} = 'tax') = (${t.taxCodeId} is not null) and (${t.kind} <> 'tax' or ${t.parentPostingId} is not null)`),
    check('folio_posting_charge', sql`${t.kind} not in ('charge', 'tax') or ${t.chargeCodeId} is not null`),
    check('folio_posting_reason', sql`${t.reversesPostingId} is null or length(trim(${t.reason})) >= 3`),
  ],
);

/**
 * Routing (FR-10.3, ADR-011, Unit 4.3): sends a reservation's charges to another window by charge code,
 * by category, or all of them, from `valid_from` (null: always) until `valid_to` (exclusive; null: open).
 * The most specific rule wins: code, then category, then all. Rules of one kind can't overlap in time
 * (EXCLUDE in the custom migration). Configuration, not ledger: rules are deleted, not reversed.
 */
export const routingRule = pgTable(
  'routing_rule',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    reservationId: uuid('reservation_id').notNull(),
    /** Text, not the enum, so the overlap constraint can use it in an expression. */
    matchCategory: text('match_category', { enum: chargeCategoryEnum.enumValues }),
    matchChargeCodeId: uuid('match_charge_code_id'),
    targetFolioId: uuid('target_folio_id').notNull(),
    validFrom: date('valid_from'),
    validTo: date('valid_to'),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'routing_rule_target_fk', columns: [t.orgId, t.propertyId, t.reservationId, t.targetFolioId], foreignColumns: [folio.orgId, folio.propertyId, folio.reservationId, folio.id] }),
    foreignKey({ name: 'routing_rule_charge_code_fk', columns: [t.orgId, t.propertyId, t.matchChargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    index('routing_rule_reservation_idx').on(t.reservationId),
    check('routing_rule_match', sql`${t.matchCategory} is null or ${t.matchChargeCodeId} is null`),
    check('routing_rule_category', sql`${t.matchCategory} is null or ${t.matchCategory} in ('room', 'fnb', 'misc', 'service_charge', 'tax', 'payment')`),
    check('routing_rule_dates', sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validFrom} < ${t.validTo}`),
  ],
);

export const paymentMethodEnum = pgEnum('payment_method', ['cash', 'card_terminal', 'bank', 'khalti', 'fonepay', 'other', 'stripe', 'razorpay']);
export const paymentKindEnum = pgEnum('payment_kind', ['payment', 'refund']);

/**
 * Money received or paid back on a folio (FR-11.1, FR-11.4; Unit 4.4). **Append-only**, like the postings:
 * each row has exactly one `folio_posting` (kind `payment`, −amount; or `refund`, +amount) and a refund is
 * a new row, never an edit. `amount_minor` is positive, in the property's currency; cash in another currency
 * also keeps the original amount, its currency and the rate used (property currency per 1 unit).
 */
export const payment = pgTable(
  'payment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    folioId: uuid('folio_id').notNull(),
    kind: paymentKindEnum('kind').notNull(),
    method: paymentMethodEnum('method').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    originalAmountMinor: bigint('original_amount_minor', { mode: 'bigint' }),
    originalCurrency: text('original_currency'),
    /** Property currency per one unit of the original currency, exact decimal (never a float). */
    fxRate: numeric('fx_rate', { precision: 18, scale: 6 }),
    reference: text('reference'),
    cardLast4: text('card_last4'),
    /** A refund of this payment; null for a payment, or a refund not tied to one. */
    refundsPaymentId: uuid('refunds_payment_id'),
    reason: text('reason'),
    /** The gateway payment it came from (Unit 4.5). */
    paymentIntentId: uuid('payment_intent_id'),
    postingId: uuid('posting_id').notNull(),
    businessDate: date('business_date').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'payment_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'payment_posting_fk', columns: [t.postingId], foreignColumns: [folioPosting.id] }),
    foreignKey({ name: 'payment_refunds_fk', columns: [t.refundsPaymentId], foreignColumns: [t.id] }),
    unique('payment_posting_unique').on(t.postingId),
    // One ledger payment per gateway intent (Unit 4.5); the FK to payment_intent is in migration 0045
    uniqueIndex('payment_intent_unique').on(t.paymentIntentId).where(sql`${t.paymentIntentId} is not null`),
    index('payment_folio_idx').on(t.folioId),
    index('payment_refunds_idx').on(t.refundsPaymentId).where(sql`${t.refundsPaymentId} is not null`),
    check('payment_amount', sql`${t.amountMinor} > 0`),
    check('payment_fx', sql`(${t.originalAmountMinor} is null and ${t.originalCurrency} is null and ${t.fxRate} is null) or (${t.originalAmountMinor} > 0 and ${t.originalCurrency} <> ${t.currency} and ${t.fxRate} > 0)`),
    check('payment_card_last4', sql`${t.cardLast4} is null or ${t.cardLast4} ~ '^[0-9]{4}$'`),
    check('payment_refund', sql`${t.kind} = 'refund' or (${t.refundsPaymentId} is null and ${t.reason} is null)`),
    check('payment_refund_reason', sql`${t.kind} = 'payment' or length(trim(${t.reason})) >= 3`),
  ],
);
