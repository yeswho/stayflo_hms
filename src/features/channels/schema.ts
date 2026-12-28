import type { ChannelCatalog } from './providers/types';
// drizzle-kit through src/models/Schema.ts: relative or package imports only.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { roomType } from '../inventory/schema';
import { ratePlan } from '../rates/schema';
import { reservation } from '../reservations/schema';
import { property } from '../tenancy/schema';

// OTA channel manager (Phase 2, P9; ARCHITECTURE §7.5, ADR-030). Unit 9.1: a property's connection to the
// channel-manager partner; Unit 9.2: its catalogue and mapping; Unit 9.3: the ARI push queue and its log; Unit 9.4: OTA booking revisions and the reservations they became. The partner's API key and the webhook secret are `property_secret`s (features/payments), never columns.

/** `fake` is the deterministic test adapter, allowed only in test mode (checked below). */
export const channelProviderEnum = pgEnum('channel_provider', ['channex', 'fake']);
/**
 * `draft`: connected and checked, not syncing yet. `active`: mapped and marked for the push (Unit 9.3);
 * `paused`: stopped by staff. `error`: an active connection the partner refuses. `disconnected` is terminal: the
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
    /** The partner's rooms and rates as last read (Unit 9.2), for mapping; mappings to codes gone from it show as broken. */
    catalog: jsonb('catalog').$type<ChannelCatalog>(),
    catalogFetchedAt: timestamp('catalog_fetched_at', { withTimezone: true }),
    /** The partner's ID for the webhook that announces bookings (Unit 9.4); null: bookings are only polled. */
    webhookId: text('webhook_id'),
    /** When the booking feed was last read without an error (Unit 9.4). */
    bookingsPulledAt: timestamp('bookings_pulled_at', { withTimezone: true }),
    /** Since when the connection has been in `error`, kept by a trigger (Unit 9.5): alerts fire after 15 minutes. */
    errorSince: timestamp('error_since', { withTimezone: true }),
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
    check('channel_connection_error_since', sql`(${t.status} = 'error') = (${t.errorSince} is not null)`),
    check('channel_connection_catalog', sql`(${t.catalog} is null) = (${t.catalogFetchedAt} is null)`),
  ],
);

/**
 * What a channel room or rate sells as in StayFlo (Unit 9.2). A *room row* (`channel_rate_code` null)
 * maps a channel room to a room type: its availability. A *rate row* maps a channel rate of that room to
 * a rate plan: its price is the plan's nightly price for `occupancy` guests, with `markup_bps` applied
 * (model.ts channelPrice). Codes are the partner's; a code that leaves the partner's catalogue keeps its
 * row, shown as broken. Configuration, not ledger: saving replaces a connection's rows.
 */
export const channelMapping = pgTable(
  'channel_mapping',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    connectionId: uuid('connection_id').notNull(),
    channelRoomCode: text('channel_room_code').notNull(),
    channelRateCode: text('channel_rate_code'),
    roomTypeId: uuid('room_type_id').notNull(),
    ratePlanId: uuid('rate_plan_id'),
    occupancy: smallint('occupancy'),
    /** Signed basis points on top of the StayFlo price (1500 = +15 %), to cover OTA commission. */
    markupBps: integer('markup_bps').default(0).notNull(),
    active: boolean('active').default(true).notNull(),
    updatedBy: text('updated_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'channel_mapping_connection_fk', columns: [t.orgId, t.propertyId, t.connectionId], foreignColumns: [channelConnection.orgId, channelConnection.propertyId, channelConnection.id] }),
    foreignKey({ name: 'channel_mapping_room_type_fk', columns: [t.orgId, t.propertyId, t.roomTypeId], foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id] }),
    foreignKey({ name: 'channel_mapping_rate_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    // A channel room sells one room type, and a room type is sold as one channel room (else its rooms are offered twice)
    uniqueIndex('channel_mapping_room_unique').on(t.connectionId, t.channelRoomCode).where(sql`${t.channelRateCode} is null`),
    uniqueIndex('channel_mapping_room_type_unique').on(t.connectionId, t.roomTypeId).where(sql`${t.channelRateCode} is null`),
    // A channel rate has one StayFlo plan
    uniqueIndex('channel_mapping_rate_unique').on(t.connectionId, t.channelRateCode).where(sql`${t.channelRateCode} is not null`),
    check('channel_mapping_kind', sql`
      (${t.channelRateCode} is null) = (${t.ratePlanId} is null)
      and (${t.channelRateCode} is null) = (${t.occupancy} is null)
      and (${t.channelRateCode} is not null or ${t.markupBps} = 0)`),
    check('channel_mapping_occupancy', sql`${t.occupancy} is null or ${t.occupancy} between 1 and 20`),
    check('channel_mapping_markup', sql`${t.markupBps} between -5000 and 10000`),
    check('channel_mapping_codes', sql`length(${t.channelRoomCode}) between 1 and 100 and (${t.channelRateCode} is null or length(${t.channelRateCode}) between 1 and 100)`),
  ],
);

/**
 * What a connection still has to send (Unit 9.3): one row per room type and night for availability
 * (`rate_plan_id` null) and per room type, plan and night for rates and restrictions. `ari.changed`
 * upserts rows, bumping `dirty_since`; the push reads them, sends the values current at push time, and
 * deletes only rows whose `dirty_since` it read, so a row dirtied again meanwhile is sent next time.
 */
export const channelAriDirty = pgTable(
  'channel_ari_dirty',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    ratePlanId: uuid('rate_plan_id'),
    stayDate: date('stay_date').notNull(),
    dirtySince: timestamp('dirty_since', { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
  },
  t => [
    foreignKey({ name: 'channel_ari_dirty_connection_fk', columns: [t.orgId, t.propertyId, t.connectionId], foreignColumns: [channelConnection.orgId, channelConnection.propertyId, channelConnection.id] }),
    foreignKey({ name: 'channel_ari_dirty_room_type_fk', columns: [t.orgId, t.propertyId, t.roomTypeId], foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id] }),
    foreignKey({ name: 'channel_ari_dirty_rate_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    unique('channel_ari_dirty_key').on(t.connectionId, t.roomTypeId, t.ratePlanId, t.stayDate).nullsNotDistinct(),
  ],
);

/**
 * One row per push to the partner (Unit 9.3): how many items, how many the partner refused and why, or the
 * error that stopped it. Settings → Channels shows the latest; rows older than 30 days are pruned nightly.
 */
export const channelSyncLog = pgTable(
  'channel_sync_log',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    connectionId: uuid('connection_id').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    durationMs: integer('duration_ms').notNull(),
    /** Dirty rows the push covered, and the items (date ranges) sent for them. */
    dirtyRows: integer('dirty_rows').notNull(),
    items: integer('items').notNull(),
    rejected: integer('rejected').default(0).notNull(),
    /** The first refusals: `{ code, date, reason }`. */
    rejections: jsonb('rejections').$type<{ code: string; date: string; reason: string }[]>().default([]).notNull(),
    /** Why nothing was sent (`unauthorized`, `not_found`, `rejected`), or null. */
    error: text('error'),
  },
  t => [
    foreignKey({ name: 'channel_sync_log_connection_fk', columns: [t.orgId, t.propertyId, t.connectionId], foreignColumns: [channelConnection.orgId, channelConnection.propertyId, channelConnection.id] }),
    index('channel_sync_log_connection_idx').on(t.connectionId, t.startedAt),
    index('channel_sync_log_started_idx').on(t.startedAt),
    check('channel_sync_log_counts', sql`${t.dirtyRows} >= 0 and ${t.items} >= 0 and ${t.rejected} between 0 and ${t.items} and ${t.durationMs} >= 0`),
  ],
);

/** `new` books, `modify` changes, `cancel` cancels: the partner's revision status (Unit 9.4). */
export const channelBookingKindEnum = pgEnum('channel_booking_kind', ['new', 'modify', 'cancel']);
/**
 * `received`: stored, not applied yet. `applied`: the reservations match it. `needs_attention`: refused
 * (no room left, unmapped, unreadable…), nothing taken, waiting for staff. `superseded`: a later revision
 * of the same booking replaced it before it was applied. `rejected`: staff declined it (they contact the OTA).
 */
export const channelBookingStatusEnum = pgEnum('channel_booking_status', ['received', 'applied', 'needs_attention', 'superseded', 'rejected']);

/**
 * One OTA booking revision as received (Unit 9.4, FR-21.4). The raw revision, which holds the guest's
 * contact details, is encrypted (`payload_ciphertext`, keyring context `channel_booking:<id>`); the columns
 * beside it are what the queue shows. Unique per connection and partner revision, so a revision that
 * arrives twice (webhook and poll, or a redelivery) is stored once. Revisions are never deleted; only the
 * status columns change.
 */
export const channelBooking = pgTable(
  'channel_booking',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    connectionId: uuid('connection_id').notNull(),
    /** The partner's IDs: the booking (shared by its revisions) and this revision. */
    bookingId: text('booking_id').notNull(),
    revisionId: text('revision_id').notNull(),
    kind: channelBookingKindEnum('kind'),
    otaName: text('ota_name'),
    /** The OTA's own booking reference, as the guest knows it. */
    otaCode: text('ota_code'),
    guestName: text('guest_name'),
    arrival: date('arrival'),
    departure: date('departure'),
    rooms: smallint('rooms'),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }),
    commissionMinor: bigint('commission_minor', { mode: 'bigint' }),
    currency: text('currency'),
    /** When the partner received the revision: one booking's revisions apply in this order. */
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
    payloadCiphertext: text('payload_ciphertext').notNull(),
    payloadKeyVersion: integer('payload_key_version').notNull(),
    status: channelBookingStatusEnum('status').default('received').notNull(),
    /** Why it needs attention: a code (`sold_out`, `unmapped_room`, `currency_mismatch`…). */
    reason: text('reason'),
    /** The refusal's details: field errors, the nights short. */
    detail: jsonb('detail').$type<Record<string, unknown>>(),
    ackedAt: timestamp('acked_at', { withTimezone: true }),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    /** Who resolved a booking that needed attention, how (`retry`, `room_type`, `overbook`, `reject`), and when. */
    resolvedBy: text('resolved_by'),
    resolution: text('resolution'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'channel_booking_connection_fk', columns: [t.orgId, t.propertyId, t.connectionId], foreignColumns: [channelConnection.orgId, channelConnection.propertyId, channelConnection.id] }),
    unique('channel_booking_revision_unique').on(t.connectionId, t.revisionId),
    index('channel_booking_queue_idx').on(t.connectionId, t.status, t.receivedAt),
    index('channel_booking_booking_idx').on(t.connectionId, t.bookingId, t.receivedAt),
    index('channel_booking_property_status_idx').on(t.propertyId, t.status),
    check('channel_booking_ids', sql`length(${t.bookingId}) between 1 and 100 and length(${t.revisionId}) between 1 and 100`),
    check('channel_booking_amounts', sql`(${t.amountMinor} is null or ${t.amountMinor} >= 0) and (${t.commissionMinor} is null or ${t.commissionMinor} >= 0)`),
    check('channel_booking_attention', sql`(${t.status} = 'needs_attention') <= (${t.reason} is not null)`),
  ],
);

/**
 * The reservation each room of an OTA booking became (Unit 9.4). `room_key` is the partner's room ID, or
 * its position when it has none. A modification matches rooms by key: a new key books, a missing one
 * cancels. A cancelled room booked again points to its new reservation.
 */
export const channelBookingRoom = pgTable(
  'channel_booking_room',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    connectionId: uuid('connection_id').notNull(),
    bookingId: text('booking_id').notNull(),
    roomKey: text('room_key').notNull(),
    reservationId: uuid('reservation_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    primaryKey({ columns: [t.connectionId, t.bookingId, t.roomKey] }),
    foreignKey({ name: 'channel_booking_room_connection_fk', columns: [t.orgId, t.propertyId, t.connectionId], foreignColumns: [channelConnection.orgId, channelConnection.propertyId, channelConnection.id] }),
    foreignKey({ name: 'channel_booking_room_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }),
    uniqueIndex('channel_booking_room_reservation_unique').on(t.reservationId),
  ],
);
