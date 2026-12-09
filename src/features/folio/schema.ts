// Folio tables (ARCHITECTURE §6.3 "Finance"). Unit 2.2 created window 1 of each reservation; Unit 4.2 adds
// postings, more windows and house accounts; routing and transfers arrive with Unit 4.3. Imported by
// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { chargeCode, taxCode } from '../accounting/schema';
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
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('folio_org_id_id_unique').on(t.orgId, t.id),
    unique('folio_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('folio_reservation_window_unique').on(t.reservationId, t.windowNo),
    check('folio_window_no', sql`${t.windowNo} between 1 and 9`),
  ],
);

export const postingKindEnum = pgEnum('posting_kind', ['charge', 'tax', 'payment', 'refund', 'adjustment', 'transfer']);
export const postingSourceEnum = pgEnum('posting_source', ['manual', 'night_audit', 'payment', 'transfer', 'import', 'cancellation']);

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
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'folio_posting_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    foreignKey({ name: 'folio_posting_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    foreignKey({ name: 'folio_posting_tax_code_fk', columns: [t.orgId, t.propertyId, t.taxCodeId], foreignColumns: [taxCode.orgId, taxCode.propertyId, taxCode.id] }),
    foreignKey({ name: 'folio_posting_parent_fk', columns: [t.parentPostingId], foreignColumns: [t.id] }),
    foreignKey({ name: 'folio_posting_reverses_fk', columns: [t.reversesPostingId], foreignColumns: [t.id] }),
    // Reverse once
    unique('folio_posting_reverses_unique').on(t.reversesPostingId),
    // Postings made by the system once per event (a cancellation fee, a night's room charge, a payment)
    uniqueIndex('folio_posting_source_unique').on(t.source, t.sourceRef).where(sql`${t.source} in ('night_audit', 'payment', 'cancellation') and ${t.parentPostingId} is null and ${t.reversesPostingId} is null`),
    index('folio_posting_folio_idx').on(t.folioId),
    index('folio_posting_property_date_idx').on(t.propertyId, t.businessDate),
    check('folio_posting_quantity', sql`${t.quantity} <> 0`),
    check('folio_posting_description', sql`length(trim(${t.description})) between 1 and 200`),
    check('folio_posting_tax', sql`(${t.kind} = 'tax') = (${t.taxCodeId} is not null) and (${t.kind} <> 'tax' or ${t.parentPostingId} is not null)`),
    check('folio_posting_charge', sql`${t.kind} not in ('charge', 'tax') or ${t.chargeCodeId} is not null`),
    check('folio_posting_reason', sql`${t.reversesPostingId} is null or length(trim(${t.reason})) >= 3`),
  ],
);
