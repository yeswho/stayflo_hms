// Halls and events (ARCHITECTURE §6.3 "Events", §7.14, ADR-042, PRD FR-27). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, customType, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { chargeCode } from '../accounting/schema';
import { companyAccount } from '../city-ledger/schema';
import { folio } from '../folio/schema';
import { groupBlock } from '../reservations/schema';
import { menuItem } from '../restaurant/schema';
import { property } from '../tenancy/schema';

const tstzrange = customType<{ data: string }>({ dataType: () => 'tstzrange' });

export const venueLayoutEnum = pgEnum('venue_layout', ['theatre', 'classroom', 'u_shape', 'boardroom', 'banquet', 'cocktail']);
export const eventTypeEnum = pgEnum('event_type', ['training', 'meeting', 'conference', 'wedding', 'party', 'other']);
export const eventStatusEnum = pgEnum('event_status', ['enquiry', 'tentative', 'confirmed', 'completed', 'cancelled', 'lost']);
export const eventSlotEnum = pgEnum('event_slot', ['half_day', 'full_day', 'evening', 'custom']);
/** A discount or a cancellation fee: a percentage (basis points) or an amount (minor units). */
export const eventAmountKindEnum = pgEnum('event_amount_kind', ['percent', 'amount']);
export const eventLineKindEnum = pgEnum('event_line_kind', ['package', 'extra', 'other']);
/** A meal on the kitchen's catering side (Unit 14.4): one step at a time, never back. */
export const eventMealStatusEnum = pgEnum('event_meal_status', ['pending', 'preparing', 'ready', 'served']);

/**
 * A hall or meeting room (FR-27.1): one whole space; a hall that is sometimes divided is two venues. Seats
 * per layout (a layout left out isn't offered) and default hire prices per slot, before tax, in the
 * property currency. Deactivated, never deleted.
 */
/** What kind of space a venue is: decides the layouts and equipment its form suggests. */
export const venueCategoryEnum = pgEnum('venue_category', ['banquet_hall', 'conference_hall', 'meeting_room', 'outdoor', 'other']);

export const venue = pgTable(
  'venue',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    category: venueCategoryEnum('category').default('other').notNull(),
    /** Layout → seats, e.g. `{ "theatre": 120, "banquet": 80 }`. */
    capacities: jsonb('capacities').$type<Partial<Record<'theatre' | 'classroom' | 'u_shape' | 'boardroom' | 'banquet' | 'cocktail', number>>>().default({}).notNull(),
    halfDayMinor: bigint('half_day_minor', { mode: 'bigint' }),
    fullDayMinor: bigint('full_day_minor', { mode: 'bigint' }),
    eveningMinor: bigint('evening_minor', { mode: 'bigint' }),
    currency: text('currency').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    sort: integer('sort').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('venue_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('venue_property_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('venue_name', sql`length(trim(${t.name})) between 2 and 60 and (${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 60)`),
    check('venue_prices', sql`coalesce(${t.halfDayMinor}, 0) >= 0 and coalesce(${t.fullDayMinor}, 0) >= 0 and coalesce(${t.eveningMinor}, 0) >= 0`),
    check('venue_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/**
 * What a venue has: a suggested item (`preset`, named on screen in the reader's language) or one typed in
 * (`name`), with how many. Replaced with the venue's form; a maintenance ticket names the item it is about.
 */
export const venueEquipment = pgTable(
  'venue_equipment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    venueId: uuid('venue_id').notNull(),
    preset: text('preset'),
    name: text('name'),
    quantity: smallint('quantity').default(1).notNull(),
    sort: smallint('sort').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'venue_equipment_venue_fk', columns: [t.orgId, t.propertyId, t.venueId], foreignColumns: [venue.orgId, venue.propertyId, venue.id] }).onDelete('cascade'),
    unique('venue_equipment_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('venue_equipment_venue_idx').on(t.venueId, t.sort),
    check('venue_equipment_what', sql`(${t.preset} is null) <> (${t.name} is null) and (${t.preset} is null or ${t.preset} ~ '^[a-z_]{2,40}$') and (${t.name} is null or length(trim(${t.name})) between 2 and 60)`),
    check('venue_equipment_quantity', sql`${t.quantity} between 1 and 999`),
  ],
);

/** The property's next event number. Locked by the upsert that hands it out, so numbers are consecutive. */
export const eventSequence = pgTable(
  'event_sequence',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').primaryKey(),
    nextNo: integer('next_no').notNull(),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('event_sequence_next', sql`${t.nextNo} >= 1`),
  ],
);

/**
 * An event booking (FR-27.1): one model for every type. The organiser is an organisation by name (and
 * PAN/VAT), or a city-ledger company account. An option date only while tentative; a reason once cancelled
 * or lost. Unit 14.3: its own house-account folio, a discount on the whole event (with a reason), the
 * cancellation terms and, once closed, who closed it. A discount's or fee's `value` is basis points for a
 * percentage and minor units for an amount.
 */
export const event = pgTable(
  'event',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventNo: integer('event_no').notNull(),
    name: text('name').notNull(),
    type: eventTypeEnum('type').notNull(),
    status: eventStatusEnum('status').default('enquiry').notNull(),
    optionDate: date('option_date'),
    statusReason: text('status_reason'),
    organiserName: text('organiser_name').notNull(),
    organiserPan: text('organiser_pan'),
    companyAccountId: uuid('company_account_id'),
    contactName: text('contact_name').notNull(),
    contactPhone: text('contact_phone'),
    contactEmail: text('contact_email'),
    notes: text('notes'),
    specialRequests: text('special_requests'),
    /** The event's account (a house account); null only for events booked before Unit 14.3, until next saved. */
    folioId: uuid('folio_id'),
    discountKind: eventAmountKindEnum('discount_kind'),
    discountValue: bigint('discount_value', { mode: 'bigint' }),
    discountReason: text('discount_reason'),
    /** Cancelling on or before this date charges nothing. */
    freeCancelUntil: date('free_cancel_until'),
    cancelFeeKind: eventAmountKindEnum('cancel_fee_kind').default('percent').notNull(),
    cancelFeeValue: bigint('cancel_fee_value', { mode: 'bigint' }).default(sql`0`).notNull(),
    /** Set when a late cancellation's fee was waived (`event.discount`). */
    cancelFeeWaivedReason: text('cancel_fee_waived_reason'),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: text('closed_by'),
    /** The group block of the event's overnight guests (Unit 14.4, FR-27.4); a block serves one event. */
    groupBlockId: uuid('group_block_id'),
    version: integer('version').default(1).notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'event_company_account_fk', columns: [t.orgId, t.propertyId, t.companyAccountId], foreignColumns: [companyAccount.orgId, companyAccount.propertyId, companyAccount.id] }),
    unique('event_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('event_property_no_unique').on(t.propertyId, t.eventNo),
    foreignKey({ name: 'event_folio_fk', columns: [t.orgId, t.propertyId, t.folioId], foreignColumns: [folio.orgId, folio.propertyId, folio.id] }),
    uniqueIndex('event_folio_unique').on(t.folioId),
    foreignKey({ name: 'event_group_block_fk', columns: [t.orgId, t.propertyId, t.groupBlockId], foreignColumns: [groupBlock.orgId, groupBlock.propertyId, groupBlock.id] }),
    uniqueIndex('event_group_block_unique').on(t.groupBlockId),
    index('event_property_status_idx').on(t.propertyId, t.status),
    check('event_name', sql`length(trim(${t.name})) between 2 and 120`),
    check('event_option', sql`(${t.optionDate} is null) or ${t.status} = 'tentative'`),
    check('event_reason', sql`(${t.status} in ('cancelled', 'lost')) = (${t.statusReason} is not null)`),
    check('event_organiser', sql`length(trim(${t.organiserName})) between 2 and 120 and (${t.organiserPan} is null or ${t.organiserPan} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$')`),
    check('event_contact', sql`length(trim(${t.contactName})) between 2 and 120 and (${t.contactPhone} is null or length(${t.contactPhone}) <= 40) and (${t.contactEmail} is null or length(${t.contactEmail}) <= 254)`),
    check('event_discount', sql`(${t.discountKind} is null) = (${t.discountValue} is null) and (${t.discountKind} is null) = (${t.discountReason} is null) and (${t.discountKind} is null or (${t.discountKind} = 'percent' and ${t.discountValue} between 1 and 10000) or (${t.discountKind} = 'amount' and ${t.discountValue} > 0)) and (${t.discountReason} is null or length(trim(${t.discountReason})) between 2 and 200)`),
    check('event_cancel_fee', sql`${t.cancelFeeValue} >= 0 and (${t.cancelFeeKind} = 'amount' or ${t.cancelFeeValue} <= 10000) and (${t.cancelFeeWaivedReason} is null or (${t.status} = 'cancelled' and length(trim(${t.cancelFeeWaivedReason})) between 2 and 200))`),
    check('event_closed', sql`(${t.closedAt} is null) = (${t.closedBy} is null) and (${t.closedAt} is null) = (${t.status} <> 'completed')`),
    check('event_text', sql`(${t.notes} is null or length(${t.notes}) <= 2000) and (${t.specialRequests} is null or length(${t.specialRequests}) <= 2000) and (${t.statusReason} is null or length(trim(${t.statusReason})) between 2 and 500)`),
  ],
);

/** A day of an event with its headcounts: expected, guaranteed (billed at least) and, after it, actual. */
export const eventDay = pgTable(
  'event_day',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id').notNull(),
    date: date('date').notNull(),
    expected: integer('expected').notNull(),
    guaranteed: integer('guaranteed').notNull(),
    actual: integer('actual'),
  },
  t => [
    foreignKey({ name: 'event_day_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }).onDelete('cascade'),
    unique('event_day_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('event_day_event_date_unique').on(t.eventId, t.date),
    check('event_day_headcounts', sql`${t.expected} between 0 and 10000 and ${t.guaranteed} between 0 and 10000 and (${t.actual} is null or ${t.actual} between 0 and 10000)`),
  ],
);

/**
 * A venue booked for a stretch of an event day (FR-27.1). `during` is `[starts_at, ends_at)`, so an evening
 * may run past midnight. `blocks_venue` is set by the service for confirmed and completed events only; the
 * exclusion constraint (custom migration) then refuses two of them sharing a venue at the same time.
 */
export const eventSession = pgTable(
  'event_session',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventDayId: uuid('event_day_id').notNull(),
    eventId: uuid('event_id').notNull(),
    venueId: uuid('venue_id').notNull(),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    during: tstzrange('during').generatedAlwaysAs(sql`tstzrange(starts_at, ends_at, '[)')`),
    layout: venueLayoutEnum('layout').notNull(),
    slot: eventSlotEnum('slot').notNull(),
    /** The hire price before tax, from the venue's default for the slot unless staff changed it. */
    priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(),
    blocksVenue: boolean('blocks_venue').default(false).notNull(),
    sort: smallint('sort').default(0).notNull(),
  },
  t => [
    foreignKey({ name: 'event_session_day_fk', columns: [t.orgId, t.propertyId, t.eventDayId], foreignColumns: [eventDay.orgId, eventDay.propertyId, eventDay.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_session_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_session_venue_fk', columns: [t.orgId, t.propertyId, t.venueId], foreignColumns: [venue.orgId, venue.propertyId, venue.id] }),
    unique('event_session_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('event_session_event_idx').on(t.eventId),
    check('event_session_times', sql`${t.endsAt} > ${t.startsAt} and ${t.endsAt} - ${t.startsAt} <= interval '24 hours'`),
    check('event_session_price', sql`${t.priceMinor} >= 0`),
  ],
);

/**
 * A meal of an event day (FR-27.2): a catering item (checked by the service), its name, charge code and
 * price per plate as they were when it was planned, a serving time and the plates planned and, once known,
 * served. Replaced with the event's sessions on each save; billed only when the event closes.
 */
export const eventMeal = pgTable(
  'event_meal',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventDayId: uuid('event_day_id').notNull(),
    eventId: uuid('event_id').notNull(),
    menuItemId: uuid('menu_item_id').notNull(),
    name: text('name').notNull(),
    chargeCodeId: uuid('charge_code_id').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    serveAt: timestamp('serve_at', { withTimezone: true }).notNull(),
    plannedPlates: integer('planned_plates').notNull(),
    servedPlates: integer('served_plates'),
    note: text('note'),
    sort: smallint('sort').default(0).notNull(),
    // The kitchen's catering side (Unit 14.4): kept across the event's saves, never posts
    status: eventMealStatusEnum('status').default('pending').notNull(),
    preparingAt: timestamp('preparing_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    servedAt: timestamp('served_at', { withTimezone: true }),
    servedBy: text('served_by'),
  },
  t => [
    foreignKey({ name: 'event_meal_day_fk', columns: [t.orgId, t.propertyId, t.eventDayId], foreignColumns: [eventDay.orgId, eventDay.propertyId, eventDay.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_meal_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_meal_item_fk', columns: [t.orgId, t.propertyId, t.menuItemId], foreignColumns: [menuItem.orgId, menuItem.propertyId, menuItem.id] }),
    foreignKey({ name: 'event_meal_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    index('event_meal_event_idx').on(t.eventId),
    // The kitchen's catering side (Unit 14.4) reads by serving time
    index('event_meal_property_serve_idx').on(t.propertyId, t.serveAt),
    check('event_meal_plates', sql`${t.plannedPlates} between 0 and 10000 and (${t.servedPlates} is null or ${t.servedPlates} between 0 and 10000)`),
    check('event_meal_price', sql`${t.unitPriceMinor} >= 0`),
    check('event_meal_text', sql`length(trim(${t.name})) between 1 and 80 and (${t.note} is null or length(${t.note}) <= 300)`),
    check('event_meal_status', sql`(${t.status} = 'served') = (${t.servedAt} is not null) and (${t.servedAt} is null) = (${t.servedBy} is null) and (${t.status} <> 'served' or ${t.servedPlates} is not null) and (${t.status} = 'pending' or ${t.preparingAt} is not null) and (${t.status} not in ('ready', 'served') or ${t.readyAt} is not null)`),
  ],
);

/**
 * A charge of the event besides hire and meals (FR-27.2): a package priced per person per day over the
 * days it covers, an extra (projector, sound, decoration…) or another charge, each with a charge code and
 * an optional discount with a reason. Replaced on each save.
 */
export const eventLine = pgTable(
  'event_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id').notNull(),
    kind: eventLineKindEnum('kind').notNull(),
    description: text('description').notNull(),
    chargeCodeId: uuid('charge_code_id').notNull(),
    quantity: integer('quantity').default(1).notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    /** The days a package covers. */
    dates: date('dates').array().default(sql`'{}'::date[]`).notNull(),
    discountKind: eventAmountKindEnum('discount_kind'),
    discountValue: bigint('discount_value', { mode: 'bigint' }),
    discountReason: text('discount_reason'),
    sort: smallint('sort').default(0).notNull(),
  },
  t => [
    foreignKey({ name: 'event_line_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_line_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    index('event_line_event_idx').on(t.eventId),
    check('event_line_amounts', sql`${t.quantity} between 1 and 10000 and ${t.unitPriceMinor} >= 0`),
    check('event_line_package', sql`(${t.kind} = 'package') = (cardinality(${t.dates}) > 0)`),
    check('event_line_discount', sql`(${t.discountKind} is null) = (${t.discountValue} is null) and (${t.discountKind} is null) = (${t.discountReason} is null) and (${t.discountKind} is null or (${t.discountKind} = 'percent' and ${t.discountValue} between 1 and 10000) or (${t.discountKind} = 'amount' and ${t.discountValue} > 0))`),
    check('event_line_text', sql`length(trim(${t.description})) between 2 and 120 and (${t.discountReason} is null or length(trim(${t.discountReason})) between 2 and 200)`),
  ],
);

/**
 * The property's event terms (FR-27.3): the front desk discount limit, how many days before the first day
 * cancelling stops being free, and the default cancellation fee. No row: the defaults.
 */
export const eventSetting = pgTable(
  'event_setting',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').primaryKey(),
    discountLimitBps: integer('discount_limit_bps').default(1000).notNull(),
    freeCancelDays: smallint('free_cancel_days').default(7).notNull(),
    cancelFeeKind: eventAmountKindEnum('cancel_fee_kind').default('percent').notNull(),
    cancelFeeValue: bigint('cancel_fee_value', { mode: 'bigint' }).default(sql`2500`).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('event_setting_values', sql`${t.discountLimitBps} between 0 and 10000 and ${t.freeCancelDays} between 0 and 365 and ${t.cancelFeeValue} >= 0 and (${t.cancelFeeKind} = 'amount' or ${t.cancelFeeValue} <= 10000)`),
  ],
);

/**
 * The event's guest list (Unit 14.4, FR-27.4): typed in or uploaded, printed as the attendance sheet. Edited
 * freely (a save replaces it), at most 1,000 names (service).
 */
export const eventAttendee = pgTable(
  'event_attendee',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    eventId: uuid('event_id').notNull(),
    name: text('name').notNull(),
    organisation: text('organisation'),
    phone: text('phone'),
    email: text('email'),
    sort: smallint('sort').default(0).notNull(),
  },
  t => [
    foreignKey({ name: 'event_attendee_event_fk', columns: [t.orgId, t.propertyId, t.eventId], foreignColumns: [event.orgId, event.propertyId, event.id] }).onDelete('cascade'),
    index('event_attendee_event_idx').on(t.eventId, t.sort),
    check('event_attendee_text', sql`length(trim(${t.name})) between 1 and 120 and (${t.organisation} is null or length(${t.organisation}) <= 120) and (${t.phone} is null or length(${t.phone}) <= 40) and (${t.email} is null or length(${t.email}) <= 254)`),
  ],
);

/**
 * Equipment the property shares between its venues (Unit 15.6, FR-28.6): projectors, microphones, chairs,
 * round tables… with how many it owns. Deactivated, never deleted.
 */
export const equipmentItem = pgTable(
  'equipment_item',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    quantity: integer('quantity').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    sort: integer('sort').default(0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('equipment_item_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('equipment_item_property_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('equipment_item_name', sql`length(trim(${t.name})) between 2 and 60 and (${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 60)`),
    check('equipment_item_quantity', sql`${t.quantity} between 1 and 9999`),
  ],
);

/**
 * Shared equipment an event session books (Unit 15.6): replaced with the event's sessions. A trigger in a
 * custom migration locks the item and refuses sessions that hold their venue (confirmed events) and
 * overlap in time when together they book more than the property owns.
 */
export const eventSessionEquipment = pgTable(
  'event_session_equipment',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    itemId: uuid('item_id').notNull(),
    quantity: integer('quantity').notNull(),
  },
  t => [
    primaryKey({ columns: [t.sessionId, t.itemId] }),
    foreignKey({ name: 'event_session_equipment_session_fk', columns: [t.orgId, t.propertyId, t.sessionId], foreignColumns: [eventSession.orgId, eventSession.propertyId, eventSession.id] }).onDelete('cascade'),
    foreignKey({ name: 'event_session_equipment_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [equipmentItem.orgId, equipmentItem.propertyId, equipmentItem.id] }),
    index('event_session_equipment_item_idx').on(t.itemId),
    check('event_session_equipment_quantity', sql`${t.quantity} between 1 and 9999`),
  ],
);
