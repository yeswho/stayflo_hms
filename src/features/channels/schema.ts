// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, pgEnum, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { property } from '../tenancy/schema';

// OTA channel manager (Phase 2, P9; ARCHITECTURE §7.5, ADR-030). Unit 9.1: a property's connection to the
// channel-manager partner. The partner's API key is a `property_secret` (features/payments), never a column.

/** `fake` is the deterministic test adapter, allowed only in test mode (checked below). */
export const channelProviderEnum = pgEnum('channel_provider', ['channex', 'fake']);
/**
 * `draft`: connected and checked, not syncing yet (mapping is Unit 9.2). `active` and `paused` arrive with
 * syncing (9.2–9.3). `error`: an active connection the partner refuses. `disconnected` is terminal: the
 * row stays for the booking history (9.4), its credentials are deleted.
 */
export const channelConnectionStatusEnum = pgEnum('channel_connection_status', ['draft', 'active', 'paused', 'error', 'disconnected']);

export const channelConnection = pgTable(
  'channel_connection',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    provider: channelProviderEnum('provider').notNull(),
    status: channelConnectionStatusEnum('status').notNull().default('draft'),
    testMode: boolean('test_mode').notNull().default(true),
    /** The property's ID at the partner (Channex: a UUID). */
    partnerPropertyId: text('partner_property_id').notNull(),
    /** The property's name at the partner, from the last successful check. */
    partnerPropertyName: text('partner_property_name'),
    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    lastOkAt: timestamp('last_ok_at', { withTimezone: true }),
    /** Why the last check failed (`unauthorized`, `not_found`, `unavailable`, `rejected`); null after a success. */
    lastError: text('last_error'),
    connectedBy: text('connected_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    // Composite FK target for mappings and bookings (9.2, 9.4)
    unique('channel_connection_org_id_unique').on(t.orgId, t.propertyId, t.id),
    // One live connection per property and provider; disconnected ones stay as history
    uniqueIndex('channel_connection_live_unique').on(t.propertyId, t.provider).where(sql`${t.status} <> 'disconnected'`),
    index('channel_connection_partner_idx').on(t.provider, t.partnerPropertyId),
    check('channel_connection_fake_test_only', sql`${t.provider} <> 'fake' or ${t.testMode}`),
    check('channel_connection_partner_id', sql`length(${t.partnerPropertyId}) between 1 and 100`),
    check('channel_connection_disconnected', sql`(${t.status} = 'disconnected') = (${t.disconnectedAt} is not null)`),
  ],
);
