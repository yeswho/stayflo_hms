// Inventory tables (ARCHITECTURE §6.3 "Inventory"). Imported by drizzle-kit through src/models/Schema.ts,
// so only relative or package imports here.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { property } from '../tenancy/schema';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

/** Housekeeping status (state machine in Unit 3.1). */
export const hkStatusEnum = pgEnum('hk_status', ['clean', 'dirty', 'inspected', 'pickup']);

/** Out of order removes the room from sellable inventory; out of service only flags it (FR-3.3, Unit 3.1). */
export const roomServiceStatusEnum = pgEnum('room_service_status', ['in_service', 'out_of_order', 'out_of_service']);

/**
 * A sellable category of room at one property (PRD FR-3.1). Rates and inventory are kept per room type.
 * Never deleted: deactivate instead, because reservations and rates will reference it.
 */
export const roomType = pgTable(
  'room_type',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(), // short uppercase code shown on the tape chart, e.g. DLX
    name: text('name').notNull(),
    baseOccupancy: smallint('base_occupancy').notNull(), // guests included in the base rate
    maxOccupancy: smallint('max_occupancy').notNull(),
    maxAdults: smallint('max_adults').notNull(),
    maxChildren: smallint('max_children').default(0).notNull(),
    sort: integer('sort').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    importBatchId: uuid('import_batch_id'), // FK to import_batch arrives with Unit 6.1
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('room_type_property_id_code_unique').on(t.propertyId, t.code),
    unique('room_type_org_id_id_unique').on(t.orgId, t.id),
    // Composite FK target that also pins the property: a room can only use its own hotel's room types
    unique('room_type_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    check('room_type_code_format', sql`${t.code} ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'`),
    check('room_type_occupancy', sql`
      ${t.maxOccupancy} between 1 and 20
      and ${t.baseOccupancy} between 1 and ${t.maxOccupancy}
      and ${t.maxAdults} between 1 and ${t.maxOccupancy}
      and ${t.maxChildren} between 0 and ${t.maxOccupancy} - 1`),
  ],
);

/** A physical room (PRD FR-3.1). Never deleted: deactivate instead. */
export const room = pgTable(
  'room',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomTypeId: uuid('room_type_id').notNull(),
    number: text('number').notNull(), // as painted on the door, e.g. 101, 2A, PH-1
    floor: text('floor'),
    hkStatus: hkStatusEnum('hk_status').default('clean').notNull(),
    serviceStatus: roomServiceStatusEnum('service_status').default('in_service').notNull(),
    features: text('features').array().default(sql`'{}'::text[]`).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    importBatchId: uuid('import_batch_id'),
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({
      name: 'room_room_type_fk',
      columns: [t.orgId, t.propertyId, t.roomTypeId],
      foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id],
    }),
    unique('room_property_id_number_unique').on(t.propertyId, t.number),
    unique('room_org_id_id_unique').on(t.orgId, t.id),
    unique('room_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('room_room_type_id_idx').on(t.roomTypeId),
    check('room_number_format', sql`${t.number} ~ '^[A-Z0-9][A-Z0-9-]{0,9}$'`),
  ],
);

/**
 * Sellable inventory per room type and night (PRD FR-3.2, FR-4.4, ADR-005/006). Rows run from the
 * property's business date to 730 days ahead (materialized by `service/inventory.ts`). `physical` is the
 * number of active rooms of the type. The CHECK makes overselling impossible on any code path: a booking
 * increments `sold` with a conditional UPDATE, and a change that would leave a night oversold fails.
 */
export const roomTypeInventory = pgTable(
  'room_type_inventory',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    roomTypeId: uuid('room_type_id').notNull(),
    stayDate: date('stay_date').notNull(), // AD, the night of the stay
    physical: integer('physical').notNull(),
    outOfOrder: integer('out_of_order').default(0).notNull(), // Unit 3.1
    sold: integer('sold').default(0).notNull(), // Unit 2.2
    overbookAllowance: integer('overbook_allowance').default(0).notNull(),
    stopSell: boolean('stop_sell').default(false).notNull(), // Unit 1.4
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdate(() => new Date()),
  },
  t => [
    primaryKey({ columns: [t.roomTypeId, t.stayDate] }),
    foreignKey({
      name: 'room_type_inventory_room_type_fk',
      columns: [t.orgId, t.propertyId, t.roomTypeId],
      foreignColumns: [roomType.orgId, roomType.propertyId, roomType.id],
    }),
    index('room_type_inventory_property_date_idx').on(t.propertyId, t.stayDate),
    check('room_type_inventory_physical', sql`${t.physical} >= 0`),
    check('room_type_inventory_allowance', sql`${t.overbookAllowance} between 0 and 99`),
    check('room_type_inventory_capacity', sql`
      ${t.sold} >= 0
      and ${t.outOfOrder} >= 0
      and ${t.sold} <= ${t.physical} - ${t.outOfOrder} + ${t.overbookAllowance}`),
  ],
);

/** What a room_status_log row records: housekeeping status (Unit 3.1); service status is date-ranged in room blocks. */
export const roomStatusFieldEnum = pgEnum('room_status_field', ['hk_status']);

/**
 * Every change of a room's housekeeping status (PRD FR-9.1, Unit 3.1): who moved it from what to what,
 * and why when the move needed a reason. Append-only: the app role may only read and insert.
 */
export const roomStatusLog = pgTable(
  'room_status_log',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomId: uuid('room_id').notNull(),
    field: roomStatusFieldEnum('field').notNull(),
    from: text('from').notNull(),
    to: text('to').notNull(),
    // The Clerk user, or "system" for a change the app makes on its own (none yet)
    by: text('by').notNull(),
    // What caused it when not a direct change on the board, e.g. "check_out"
    source: text('source'),
    at: timestamp('at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'room_status_log_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    index('room_status_log_room_at_idx').on(t.roomId, t.at),
    index('room_status_log_property_at_idx').on(t.propertyId, t.at),
    check('room_status_log_changed', sql`${t.from} <> ${t.to}`),
  ],
);
