// Folio tables (ARCHITECTURE §6.3 "Folio"). Unit 2.2 creates only the shell: window 1 of each reservation,
// so the reservation page has somewhere to show charges. Postings, house accounts and routing arrive with
// Units 4.2–4.3. Imported by drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { check, foreignKey, pgEnum, pgTable, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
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
    unique('folio_reservation_window_unique').on(t.reservationId, t.windowNo),
    check('folio_window_no', sql`${t.windowNo} between 1 and 9`),
  ],
);
