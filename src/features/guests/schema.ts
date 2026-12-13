// Guest tables (ARCHITECTURE §6.3 "Guests & reservations"). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { boolean, check, date, foreignKey, index, jsonb, pgEnum, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { organization } from '../tenancy/schema';

/** The identity document recorded at check-in (FR-5.1, FR-8.2). Passport and visa have their own columns. */
export const idDocTypeEnum = pgEnum('id_doc_type', ['citizenship', 'passport', 'driving_licence', 'national_id', 'voter_id', 'other']);

export type GuestAddress = { line?: string; city?: string; country?: string };

/**
 * A guest profile, shared by every property of the group (ADR-002, PRD FR-5.1). Email is stored lowercased
 * and phone normalized (`+977…`), so duplicate checks and prefix search compare like with like. The ID
 * document, passport and visa numbers are PII: only `guest.pii.read` sees them, and each view is audited.
 * Search indexes (text_pattern_ops for prefix LIKE) are in the custom migration.
 */
export const guest = pgTable(
  'guest',
  {
    orgId: text('org_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').default('').notNull(), // empty for a guest with a single name
    email: text('email'),
    phone: text('phone'),
    nationality: text('nationality'), // ISO 3166-1 alpha-2
    idDocType: idDocTypeEnum('id_doc_type'),
    idDocNumber: text('id_doc_number'),
    passportNo: text('passport_no'),
    visaNo: text('visa_no'),
    dob: date('dob'),
    address: jsonb('address').$type<GuestAddress>().default({}).notNull(),
    company: text('company'),
    notes: text('notes'),
    vip: boolean('vip').default(false).notNull(),
    marketingConsent: boolean('marketing_consent').default(false).notNull(),
    /** ID document scans taken with the profile (`org/{orgId}/id_scan/…` references, ADR-027). PII. */
    idScanKeys: text('id_scan_keys').array().default(sql`'{}'::text[]`).notNull(),
    importBatchId: uuid('import_batch_id'), // FK to import_batch arrives with Unit 6.1
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId], foreignColumns: [organization.id] }),
    unique('guest_org_id_id_unique').on(t.orgId, t.id),
    index('guest_org_created_idx').on(t.orgId, t.createdAt),
    check('guest_first_name', sql`length(btrim(${t.firstName})) between 1 and 100`),
    check('guest_email_format', sql`${t.email} is null or (${t.email} = lower(${t.email}) and ${t.email} ~ '^[^@\\s]+@[^@\\s]+$')`),
    check('guest_phone_format', sql`${t.phone} is null or ${t.phone} ~ '^\\+?[0-9]{6,15}$'`),
    check('guest_id_scans', sql`cardinality(${t.idScanKeys}) <= 4`),
    check('guest_nationality_format', sql`${t.nationality} is null or ${t.nationality} ~ '^[A-Z]{2}$'`),
  ],
);
