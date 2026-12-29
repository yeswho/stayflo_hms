// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { check, foreignKey, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

// Transactional email (Unit 10.3, ADR-032). One row per email the provider accepted, keyed by what it was
// sent for: the job that sends it looks here first, so a retried job never sends twice. Append-only.

export const emailLog = pgTable(
  'email_log',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    /** What the email is for, unique per org: `booking_confirmed:<reservation>:<event>`, `notification:<…>:<user>`. */
    dedupeKey: text('dedupe_key').notNull(),
    /** booking_confirmed, booking_modified, booking_cancelled, staff_alert or statement (Unit 11.3). */
    kind: text('kind').notNull(),
    recipient: text('recipient').notNull(),
    language: text('language').notNull(),
    reservationId: uuid('reservation_id'),
    /** The provider that took it (`resend`, `log`) and its message id. */
    provider: text('provider').notNull(),
    providerMessageId: text('provider_message_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('email_log_dedupe_unique').on(t.orgId, t.dedupeKey),
    index('email_log_reservation_idx').on(t.reservationId),
    check('email_log_kind', sql`${t.kind} in ('booking_confirmed', 'booking_modified', 'booking_cancelled', 'staff_alert', 'statement', 'deposit_reminder', 'partner_invite')`),
    check('email_log_language', sql`${t.language} in ('en', 'ne')`),
  ],
);
