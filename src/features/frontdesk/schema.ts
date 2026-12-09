// Front desk tables (ARCHITECTURE §6.3 "Guests & reservations"). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { reservation } from '../reservations/schema';

/**
 * The check-in record of a stay (PRD FR-8.2): who stays, the foreign-guest police fields that aren't on
 * the guest profile (purpose, arrived from, next destination), whether the guest signed the paper card,
 * and the object keys of the ID scans (private bucket, `org/{orgId}/…`). One per reservation. Passport
 * and visa numbers stay on the guest, where `guest.pii.read` guards them.
 */
export const registration = pgTable(
  'registration',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    reservationId: uuid('reservation_id').notNull(),
    guestIds: uuid('guest_ids').array().notNull(),
    purposeOfVisit: text('purpose_of_visit'),
    arrivedFrom: text('arrived_from'),
    nextDestination: text('next_destination'),
    /** When the guest signed the printed registration card; null if they haven't yet. */
    signedAt: timestamp('signed_at', { withTimezone: true }),
    idScanKeys: text('id_scan_keys').array().default(sql`'{}'::text[]`).notNull(),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'registration_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }),
    unique('registration_reservation_unique').on(t.reservationId),
    check('registration_guests', sql`cardinality(${t.guestIds}) between 1 and 20`),
    check('registration_scans', sql`cardinality(${t.idScanKeys}) <= 4`),
  ],
);
