// Reservation tables (ARCHITECTURE §6.3 "Guests & reservations", §7.1). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { guest } from '../guests/schema';
import { room, roomType } from '../inventory/schema';
import { ratePlan } from '../rates/schema';
import { property } from '../tenancy/schema';

export const reservationStatusEnum = pgEnum('reservation_status', ['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show']);
export const reservationSourceEnum = pgEnum('reservation_source', ['walk_in', 'phone', 'email', 'ota', 'direct', 'import', 'portal']);
/** How the booking is secured. Card details are never stored here (payments arrive in P4). */
export const guaranteeEnum = pgEnum('reservation_guarantee', ['none', 'card', 'deposit', 'company']);

/** A Postgres `daterange`, read and written as its text form (`[2026-12-08,2026-12-10)`). */
const daterange = customType<{ data: string }>({ dataType: () => 'daterange' });

export const groupBlockStatusEnum = pgEnum('group_block_status', ['open', 'released']);

/**
 * A group block (Unit 12.1, PRD FR-24.1, ADR-037): rooms held per room type and night for a wedding or tour,
 * filled over time with named reservations (pick-up). Its held rooms count in `room_type_inventory.sold`, so
 * availability and the channel push follow without new rules; on the release date the rooms nobody picked
 * up go back (`status` released). Deposits are payments on its own house account, `folio_id` (FK in the
 * custom migration: the folio schema is another feature's).
 */
export const groupBlock = pgTable(
  'group_block',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    /** The plan the group's reservations are on: meal plan, tax and cancellation policy. Prices are the block's. */
    ratePlanId: uuid('rate_plan_id').notNull(),
    arrival: date('arrival').notNull(),
    departure: date('departure').notNull(),
    /** The last business day the block holds its rooms: the next day the rooms nobody picked up go back to sale. */
    releaseDate: date('release_date').notNull(),
    status: groupBlockStatusEnum('status').default('open').notNull(),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    folioId: uuid('folio_id').notNull(),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    contactPhone: text('contact_phone'),
    notes: text('notes'),
    version: integer('version').default(1).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'group_block_rate_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    unique('group_block_org_id_unique').on(t.orgId, t.id),
    unique('group_block_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('group_block_folio_unique').on(t.folioId),
    index('group_block_property_arrival_idx').on(t.propertyId, t.arrival),
    index('group_block_open_release_idx').on(t.releaseDate).where(sql`${t.status} = 'open'`),
    check('group_block_dates', sql`${t.departure} > ${t.arrival} and ${t.departure} - ${t.arrival} <= 60 and ${t.releaseDate} < ${t.arrival}`),
    check('group_block_name', sql`length(trim(${t.name})) between 2 and 120`),
    check('group_block_released', sql`(${t.status} = 'released') = (${t.releasedAt} is not null)`),
    check('group_block_contact', sql`(${t.contactName} is null or length(${t.contactName}) <= 120) and (${t.contactEmail} is null or length(${t.contactEmail}) <= 254) and (${t.contactPhone} is null or length(${t.contactPhone}) <= 40) and (${t.notes} is null or length(${t.notes}) <= 2000)`),
  ],
);

/** A room type in a group block and the group's nightly price for it (minor units, the property currency). */
export const groupBlockRoom = pgTable(
  'group_block_room',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    blockId: uuid('block_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    rateMinor: bigint('rate_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.blockId, t.roomTypeId] }),
    unique('group_block_room_scope_unique').on(t.orgId, t.propertyId, t.blockId, t.roomTypeId),
    foreignKey({ name: 'group_block_room_block_fk', columns: [t.orgId, t.propertyId, t.blockId], foreignColumns: [groupBlock.orgId, groupBlock.propertyId, groupBlock.id] }).onDelete('cascade'),
    foreignKey({ name: 'group_block_room_type_fk', columns: [t.orgId, t.propertyId, t.roomTypeId], foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id] }),
    check('group_block_room_rate', sql`${t.rateMinor} > 0`),
  ],
);

/**
 * Rooms of one type a group block holds on one night (`held`, counted in `room_type_inventory.sold`) and how
 * many its reservations use (`picked`). `picked <= held` is what keeps a pick-up inside the block.
 */
export const groupBlockNight = pgTable(
  'group_block_night',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    blockId: uuid('block_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    stayDate: date('stay_date').notNull(),
    held: integer('held').notNull(),
    picked: integer('picked').default(0).notNull(),
  },
  t => [
    primaryKey({ columns: [t.blockId, t.roomTypeId, t.stayDate] }),
    foreignKey({ name: 'group_block_night_room_fk', columns: [t.orgId, t.propertyId, t.blockId, t.roomTypeId], foreignColumns: [groupBlockRoom.orgId, groupBlockRoom.propertyId, groupBlockRoom.blockId, groupBlockRoom.roomTypeId] }).onDelete('cascade'),
    check('group_block_night_counts', sql`${t.held} between 0 and 999 and ${t.picked} >= 0 and ${t.picked} <= ${t.held}`),
  ],
);

/**
 * A group block's deposit schedule: what the group owes by when (Unit 12.1). Paid is worked out from the
 * payments on the block's house account, earliest due first. `reminded_at`: the reminder to the contact went.
 */
export const groupBlockDeposit = pgTable(
  'group_block_deposit',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    blockId: uuid('block_id').notNull(),
    dueDate: date('due_date').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    label: text('label'),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'group_block_deposit_block_fk', columns: [t.orgId, t.propertyId, t.blockId], foreignColumns: [groupBlock.orgId, groupBlock.propertyId, groupBlock.id] }).onDelete('cascade'),
    index('group_block_deposit_block_idx').on(t.blockId, t.dueDate),
    check('group_block_deposit_amount', sql`${t.amountMinor} > 0`),
    check('group_block_deposit_label', sql`${t.label} is null or length(${t.label}) between 1 and 80`),
  ],
);

/**
 * One booking of one room type at one property (PRD FR-6.1). `stay` is generated from arrival and departure
 * (`[arrival, departure)`) for range queries (tape chart, Unit 2.5; gist index in the custom migration).
 * Prices live in `reservation_night`, a snapshot taken at booking.
 */
export const reservation = pgTable(
  'reservation',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    confirmationNo: text('confirmation_no').notNull(),
    guestId: uuid('guest_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    ratePlanId: uuid('rate_plan_id').notNull(),
    arrival: date('arrival').notNull(),
    departure: date('departure').notNull(),
    stay: daterange('stay').generatedAlwaysAs(sql`daterange(arrival, departure, '[)')`),
    adults: smallint('adults').notNull(),
    children: smallint('children').default(0).notNull(),
    status: reservationStatusEnum('status').default('confirmed').notNull(),
    source: reservationSourceEnum('source').notNull(),
    channelRef: text('channel_ref'),
    /** The OTA a channel booking came from (Booking.com, Agoda…), for the badge and reports (Unit 9.5); null otherwise. */
    channel: text('channel'),
    groupCode: text('group_code'),
    /** The group block this reservation was picked up from (Unit 12.1): its nights come from the block's rooms. */
    groupBlockId: uuid('group_block_id'),
    /**
     * The company account that booked it through the partner portal (Unit 12.2): its users see it, and an
     * agency earns commission on it. The FK is in the custom migration (this schema can't import that one).
     */
    companyAccountId: uuid('company_account_id'),
    guarantee: guaranteeEnum('guarantee').default('none').notNull(),
    specialRequests: text('special_requests'),
    /**
     * A booking from the hotel's website waiting for its online payment (Unit 10.3): the room is sold, and
     * the hold is released (the reservation cancelled) at this time unless the payment arrives first.
     */
    holdExpiresAt: timestamp('hold_expires_at', { withTimezone: true }),
    /** The language the guest booked in on the website, for their emails (Unit 10.3); null for other bookings. */
    contactLanguage: text('contact_language'),
    /** Set when the nightly price was overridden at booking (`reservation.override_rate`). */
    rateOverrideReason: text('rate_override_reason'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    noShowAt: timestamp('no_show_at', { withTimezone: true }),
    /** When the guest checked in and out (Unit 2.7, FR-8.2/8.4). */
    checkedInAt: timestamp('checked_in_at', { withTimezone: true }),
    checkedOutAt: timestamp('checked_out_at', { withTimezone: true }),
    /** The fee a cancellation or no-show incurred under the plan's policy (posted to the folio by Unit 4.2). */
    cancellationFeeMinor: bigint('cancellation_fee_minor', { mode: 'bigint' }),
    version: integer('version').default(1).notNull(),
    importBatchId: uuid('import_batch_id'), // FK to import_batch arrives with Unit 6.1
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'reservation_guest_fk', columns: [t.orgId, t.guestId], foreignColumns: [guest.orgId, guest.id] }),
    foreignKey({ name: 'reservation_room_type_fk', columns: [t.orgId, t.propertyId, t.roomTypeId], foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id] }),
    foreignKey({ name: 'reservation_rate_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    foreignKey({ name: 'reservation_group_block_fk', columns: [t.orgId, t.propertyId, t.groupBlockId], foreignColumns: [groupBlock.orgId, groupBlock.propertyId, groupBlock.id] }),
    index('reservation_group_block_idx').on(t.groupBlockId).where(sql`${t.groupBlockId} is not null`),
    index('reservation_company_account_idx').on(t.companyAccountId, t.arrival).where(sql`${t.companyAccountId} is not null`),
    unique('reservation_property_confirmation_unique').on(t.propertyId, t.confirmationNo),
    unique('reservation_org_id_id_unique').on(t.orgId, t.id),
    unique('reservation_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('reservation_property_arrival_idx').on(t.propertyId, t.arrival),
    index('reservation_property_departure_idx').on(t.propertyId, t.departure),
    index('reservation_property_status_idx').on(t.propertyId, t.status),
    index('reservation_org_guest_idx').on(t.orgId, t.guestId),
    check('reservation_dates', sql`${t.departure} > ${t.arrival}`),
    check('reservation_occupancy', sql`${t.adults} between 1 and 20 and ${t.children} between 0 and 20`),
    check('reservation_cancelled', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null)`),
    check('reservation_no_show', sql`(${t.status} = 'no_show') = (${t.noShowAt} is not null)`),
    check('reservation_checked_in', sql`(${t.status} in ('checked_in', 'checked_out')) = (${t.checkedInAt} is not null)`),
    check('reservation_checked_out', sql`(${t.status} = 'checked_out') = (${t.checkedOutAt} is not null)`),
    check('reservation_channel', sql`${t.channel} is null or length(${t.channel}) between 1 and 100`),
    check('reservation_contact_language', sql`${t.contactLanguage} is null or ${t.contactLanguage} in ('en', 'ne')`),
    check('reservation_hold', sql`${t.holdExpiresAt} is null or (${t.source} = 'direct' and ${t.status} in ('confirmed', 'cancelled'))`),
    check('reservation_fee', sql`${t.cancellationFeeMinor} is null or (${t.cancellationFeeMinor} >= 0 and ${t.status} in ('cancelled', 'no_show'))`),
  ],
);

export const vehicleKindEnum = pgEnum('vehicle_kind', ['car', 'motorbike', 'jeep_suv', 'van', 'bus', 'other']);

/**
 * A vehicle that came with a stay (Unit 14.1, FR-26.1): which guest owns which car, for the security desk.
 * Parking is first come, so there is no spot. `plate` is as typed; `plate_key` is upper case, Devanagari
 * digits as ASCII, without spaces, hyphens or dots, for matching (`BA 2 PA 1234` = `ba-2-pa-1234`, and
 * `बा २ प १२३४` is found by `1234`). At most 5 per stay (the service).
 */
export const reservationVehicle = pgTable(
  'reservation_vehicle',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    reservationId: uuid('reservation_id').notNull(),
    plate: text('plate').notNull(),
    plateKey: text('plate_key').notNull(),
    kind: vehicleKindEnum('kind').default('car').notNull(),
    note: text('note'),
    /** Its place in the stay's list, as staff entered it. */
    sort: smallint('sort').default(0).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ name: 'reservation_vehicle_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }).onDelete('cascade'),
    unique('reservation_vehicle_plate_unique').on(t.reservationId, t.plateKey),
    index('reservation_vehicle_property_plate_idx').on(t.propertyId, t.plateKey),
    check('reservation_vehicle_plate', sql`length(trim(${t.plate})) between 2 and 20 and length(${t.plateKey}) between 2 and 20 and ${t.plateKey} !~ '[[:space:]-]'`),
    check('reservation_vehicle_note', sql`${t.note} is null or length(${t.note}) <= 100`),
  ],
);

/**
 * The price of each night, snapshotted at booking (ADR-007): later rate changes don't touch it. Night audit
 * posts room charges from here, and `posted_posting_id` makes that idempotent (Unit 4.10).
 */
export const reservationNight = pgTable(
  'reservation_night',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    reservationId: uuid('reservation_id').notNull(),
    stayDate: date('stay_date').notNull(),
    ratePlanId: uuid('rate_plan_id').notNull(),
    /** What the guest pays for the night (room plus extra guests), tax-inclusive or not as the plan says. */
    amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
    /** The quoted price before an override; equal to `amount_minor` without one. */
    quotedMinor: bigint('quoted_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    postedPostingId: uuid('posted_posting_id'), // FK to folio_posting in migration 0054 (set once, Unit 4.10)
  },
  t => [
    primaryKey({ columns: [t.reservationId, t.stayDate] }),
    foreignKey({ name: 'reservation_night_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }),
    foreignKey({ name: 'reservation_night_rate_plan_fk', columns: [t.orgId, t.propertyId, t.ratePlanId], foreignColumns: [ratePlan.orgId, ratePlan.propertyId, ratePlan.id] }),
    index('reservation_night_property_date_idx').on(t.propertyId, t.stayDate),
    check('reservation_night_amount', sql`${t.amountMinor} >= 0 and ${t.quotedMinor} >= 0`),
  ],
);

/**
 * The next confirmation number of each property (`POK-100001`). Taken under the row lock at the end of
 * the booking transaction, so a rolled-back booking gives its number back.
 */
export const confirmationSequence = pgTable(
  'confirmation_sequence',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').primaryKey(),
    prefix: text('prefix').notNull(),
    nextValue: integer('next_value').default(100001).notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('confirmation_sequence_prefix', sql`${t.prefix} ~ '^[A-Z]{3}$'`),
  ],
);

export const assignmentKindEnum = pgEnum('room_assignment_kind', ['reservation', 'block']);
/** Out of order takes the room out of inventory; out of service only flags it (PRD FR-3.3). */
export const blockTypeEnum = pgEnum('room_block_type', ['out_of_order', 'out_of_service']);

/**
 * A room held for a date range (ADR-005, ARCHITECTURE §7.1): by a reservation (part or all of its stay;
 * a mid-stay move gives it two) or by a block. Rows are never changed, only released (`released_at`) and
 * replaced, so the history of moves stays. The custom migration adds
 * `EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (released_at IS NULL AND block_type IS DISTINCT FROM 'out_of_service')`:
 * a room can't be held twice for the same night, and out-of-order blocks share that guarantee.
 */
export const roomAssignment = pgTable(
  'room_assignment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomId: uuid('room_id').notNull(),
    kind: assignmentKindEnum('kind').notNull(),
    reservationId: uuid('reservation_id'),
    blockType: blockTypeEnum('block_type'),
    blockReason: text('block_reason'),
    startDate: date('start_date').notNull(),
    endDate: date('end_date').notNull(),
    stay: daterange('stay').generatedAlwaysAs(sql`daterange(start_date, end_date, '[)')`),
    releasedAt: timestamp('released_at', { withTimezone: true }),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'room_assignment_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    foreignKey({ name: 'room_assignment_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }),
    index('room_assignment_reservation_idx').on(t.reservationId),
    // Composite FK target for a maintenance ticket's out-of-order block (Unit 3.3)
    unique('room_assignment_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    check('room_assignment_dates', sql`${t.endDate} > ${t.startDate}`),
    check('room_assignment_kind', sql`(${t.kind} = 'reservation') = (${t.reservationId} is not null) and (${t.kind} = 'block') = (${t.blockType} is not null)`),
    check('room_assignment_reason', sql`${t.kind} = 'reservation' or length(trim(${t.blockReason})) >= 3`),
  ],
);
