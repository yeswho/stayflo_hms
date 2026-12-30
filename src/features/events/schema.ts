// Halls and events (ARCHITECTURE §6.3 "Events", §7.14, ADR-042, PRD FR-27). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, customType, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { companyAccount } from '../city-ledger/schema';
import { property } from '../tenancy/schema';

const tstzrange = customType<{ data: string }>({ dataType: () => 'tstzrange' });

export const venueLayoutEnum = pgEnum('venue_layout', ['theatre', 'classroom', 'u_shape', 'boardroom', 'banquet', 'cocktail']);
export const eventTypeEnum = pgEnum('event_type', ['training', 'meeting', 'conference', 'wedding', 'party', 'other']);
export const eventStatusEnum = pgEnum('event_status', ['enquiry', 'tentative', 'confirmed', 'completed', 'cancelled', 'lost']);
export const eventSlotEnum = pgEnum('event_slot', ['half_day', 'full_day', 'evening', 'custom']);

/**
 * A hall or meeting room (FR-27.1): one whole space; a hall that is sometimes divided is two venues. Seats
 * per layout (a layout left out isn't offered) and default hire prices per slot, before tax, in the
 * property currency. Deactivated, never deleted.
 */
export const venue = pgTable(
  'venue',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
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
 * or lost. Charges, the event's account, discounts and cancellation terms arrive with Unit 14.3.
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
    index('event_property_status_idx').on(t.propertyId, t.status),
    check('event_name', sql`length(trim(${t.name})) between 2 and 120`),
    check('event_option', sql`(${t.optionDate} is null) or ${t.status} = 'tentative'`),
    check('event_reason', sql`(${t.status} in ('cancelled', 'lost')) = (${t.statusReason} is not null)`),
    check('event_organiser', sql`length(trim(${t.organiserName})) between 2 and 120 and (${t.organiserPan} is null or ${t.organiserPan} ~ '^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$')`),
    check('event_contact', sql`length(trim(${t.contactName})) between 2 and 120 and (${t.contactPhone} is null or length(${t.contactPhone}) <= 40) and (${t.contactEmail} is null or length(${t.contactEmail}) <= 254)`),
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
    index('event_session_event_idx').on(t.eventId),
    check('event_session_times', sql`${t.endsAt} > ${t.startsAt} and ${t.endsAt} - ${t.startsAt} <= interval '24 hours'`),
    check('event_session_price', sql`${t.priceMinor} >= 0`),
  ],
);
