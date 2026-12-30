// Restaurant tables (ARCHITECTURE §6.3 "Restaurant", PRD M20). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { chargeCode } from '../accounting/schema';
import { folioPosting } from '../folio/schema';
import { room } from '../inventory/schema';
import { reservation } from '../reservations/schema';
import { property } from '../tenancy/schema';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

/** A section of the property's menu (FR-20.2), e.g. Breakfast or Drinks. Never deleted by the app: deactivated. */
/** Room service items show on the guest QR menu and room-service orders; catering items only on event meals (Unit 14.3). */
export const menuCategoryKindEnum = pgEnum('menu_category_kind', ['room_service', 'catering']);

export const menuCategory = pgTable(
  'menu_category',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'), // shown on the Nepali guest menu when set
    kind: menuCategoryKindEnum('kind').default('room_service').notNull(),
    sort: integer('sort').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    importBatchId: uuid('import_batch_id'), // FK to import_batch arrives with Unit 6.1
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('menu_category_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('menu_category_property_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('menu_category_name', sql`length(trim(${t.name})) between 1 and 60`),
    check('menu_category_name_ne', sql`${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 60`),
  ],
);

/**
 * A dish or drink (FR-20.2). Billed under its charge code (category `fnb`, checked by the service), so the
 * code's taxes apply when a delivered order posts to the folio (Unit 5.7). Kitchen orders keep a snapshot
 * of name, charge code and price, so editing an item never changes an order.
 */
export const menuItem = pgTable(
  'menu_item',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    categoryId: uuid('category_id').notNull(),
    code: text('code'), // optional short code for imports and the kitchen, e.g. MOMO-C
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    description: text('description').default('').notNull(),
    descriptionNe: text('description_ne'),
    chargeCodeId: uuid('charge_code_id').notNull(),
    priceMinor: bigint('price_minor', { mode: 'bigint' }).notNull(), // before service charge and VAT
    currency: text('currency').notNull(),
    avgPrepMinutes: smallint('avg_prep_minutes').default(15).notNull(),
    isVeg: boolean('is_veg').default(false).notNull(),
    isAvailable: boolean('is_available').default(true).notNull(), // false = sold out for now
    isActive: boolean('is_active').default(true).notNull(),
    sort: integer('sort').default(0).notNull(),
    importBatchId: uuid('import_batch_id'), // FK to import_batch arrives with Unit 6.1
    ...timestamps,
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'menu_item_category_fk', columns: [t.orgId, t.propertyId, t.categoryId], foreignColumns: [menuCategory.orgId, menuCategory.propertyId, menuCategory.id] }),
    foreignKey({ name: 'menu_item_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    // Composite FK target for kitchen_order_item (Unit 5.4)
    unique('menu_item_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    unique('menu_item_property_code_unique').on(t.propertyId, t.code),
    check('menu_item_code', sql`${t.code} is null or ${t.code} ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'`),
    check('menu_item_name', sql`length(trim(${t.name})) between 1 and 80`),
    check('menu_item_name_ne', sql`${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 80`),
    check('menu_item_description', sql`length(${t.description}) <= 300 and (${t.descriptionNe} is null or length(${t.descriptionNe}) <= 300)`),
    check('menu_item_price', sql`${t.priceMinor} > 0`),
    check('menu_item_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('menu_item_prep', sql`${t.avgPrepMinutes} between 0 and 240`),
  ],
);

/**
 * A room's QR code (FR-20.3, ADR-026): the token in the URL a guest scans, `/r/<token>`. 32 random bytes,
 * base64url, stored readable so staff can reprint; rotating replaces it and the old code stops working.
 * A trigger on `room` creates one for every new room (custom migration), and the migration backfilled
 * existing rooms. Public pages resolve a token only through `stayflo_resolve_room_qr(token)`.
 */
export const roomQr = pgTable(
  'room_qr',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    roomId: uuid('room_id').primaryKey(),
    token: text('token').notNull(),
    rotatedAt: timestamp('rotated_at', { withTimezone: true }),
    rotatedBy: text('rotated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'room_qr_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    unique('room_qr_token_unique').on(t.token),
    check('room_qr_token', sql`${t.token} ~ '^[A-Za-z0-9_-]{43}$'`),
  ],
);

/**
 * The next kitchen order ticket (KOT) number of a business day (FR-20.5). Taken with an upsert whose row
 * lock lasts until COMMIT, so numbers are consecutive per day and a rolled-back order consumes none.
 */
export const kotSequence = pgTable(
  'kot_sequence',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    businessDate: date('business_date').notNull(),
    nextNo: integer('next_no').notNull(),
  },
  t => [
    primaryKey({ columns: [t.propertyId, t.businessDate] }),
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    check('kot_sequence_next', sql`${t.nextNo} >= 1`),
  ],
);

export const kitchenOrderSourceEnum = pgEnum('kitchen_order_source', ['guest_qr', 'staff']);
export const kitchenOrderStatusEnum = pgEnum('kitchen_order_status', ['placed', 'preparing', 'ready', 'delivered', 'cancelled']);

/**
 * A room-service order and its kitchen ticket (FR-20.5, ADR-026). Belongs to the reservation, not the room,
 * so a room move doesn't affect it. Delivered and cancelled orders are final (trigger, `SF001`); billing
 * happens on delivery (Unit 5.7). The guest name and room are snapshots for the kitchen screen.
 */
export const kitchenOrder = pgTable(
  'kitchen_order',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    businessDate: date('business_date').notNull(),
    kotNo: integer('kot_no').notNull(),
    roomId: uuid('room_id').notNull(),
    reservationId: uuid('reservation_id').notNull(),
    source: kitchenOrderSourceEnum('source').notNull(),
    status: kitchenOrderStatusEnum('status').default('placed').notNull(),
    guestName: text('guest_name').notNull(),
    note: text('note').default('').notNull(),
    /** A staff user id, or `guest:<reservation id>` for a guest's own order (Unit 5.5). */
    placedBy: text('placed_by').notNull(),
    placedAt: timestamp('placed_at', { withTimezone: true }).defaultNow().notNull(),
    preparingAt: timestamp('preparing_at', { withTimezone: true }),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveredBy: text('delivered_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: text('cancelled_by'),
    cancelReason: text('cancel_reason'),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'kitchen_order_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    foreignKey({ name: 'kitchen_order_reservation_fk', columns: [t.orgId, t.propertyId, t.reservationId], foreignColumns: [reservation.orgId, reservation.propertyId, reservation.id] }),
    unique('kitchen_order_kot_unique').on(t.propertyId, t.businessDate, t.kotNo),
    unique('kitchen_order_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('kitchen_order_status_idx').on(t.propertyId, t.status),
    index('kitchen_order_reservation_idx').on(t.reservationId),
    check('kitchen_order_kot_no', sql`${t.kotNo} >= 1`),
    check('kitchen_order_note', sql`length(${t.note}) <= 300`),
    check('kitchen_order_cancelled', sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null and length(trim(${t.cancelReason})) between 3 and 200)`),
    check('kitchen_order_delivered', sql`(${t.status} = 'delivered') = (${t.deliveredAt} is not null)`),
  ],
);

/**
 * One line of a kitchen order: the menu item as it was when ordered (name, charge code and price are
 * snapshots, so a later menu change doesn't touch it). Nothing changes after insert except `posting_id`,
 * set once when delivery bills it (trigger, `SF001`).
 */
export const kitchenOrderItem = pgTable(
  'kitchen_order_item',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id').notNull(),
    menuItemId: uuid('menu_item_id').notNull(),
    name: text('name').notNull(),
    chargeCodeId: uuid('charge_code_id').notNull(),
    unitPriceMinor: bigint('unit_price_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    quantity: integer('quantity').notNull(),
    note: text('note').default('').notNull(),
    postingId: uuid('posting_id'),
  },
  t => [
    foreignKey({ name: 'kitchen_order_item_order_fk', columns: [t.orgId, t.propertyId, t.orderId], foreignColumns: [kitchenOrder.orgId, kitchenOrder.propertyId, kitchenOrder.id] }),
    foreignKey({ name: 'kitchen_order_item_menu_item_fk', columns: [t.orgId, t.propertyId, t.menuItemId], foreignColumns: [menuItem.orgId, menuItem.propertyId, menuItem.id] }),
    foreignKey({ name: 'kitchen_order_item_charge_code_fk', columns: [t.orgId, t.propertyId, t.chargeCodeId], foreignColumns: [chargeCode.orgId, chargeCode.propertyId, chargeCode.id] }),
    foreignKey({ name: 'kitchen_order_item_posting_fk', columns: [t.postingId], foreignColumns: [folioPosting.id] }),
    index('kitchen_order_item_order_idx').on(t.orderId),
    check('kitchen_order_item_quantity', sql`${t.quantity} between 1 and 50`),
    check('kitchen_order_item_price', sql`${t.unitPriceMinor} > 0`),
    check('kitchen_order_item_note', sql`length(${t.note}) <= 200`),
  ],
);

export const guestAttemptKindEnum = pgEnum('guest_attempt_kind', ['verify', 'order']);

/**
 * One guest try from a room QR code (ADR-026): a last-name verification or an order. The rate limit counts
 * these in a sliding window per room and per address (`restaurant/model.ts` GUEST_LIMITS). `ip_hash` is an
 * HMAC of the address, never the address. Pruned after 7 days (Unit 5.7).
 */
export const guestAccessAttempt = pgTable(
  'guest_access_attempt',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    roomId: uuid('room_id').notNull(),
    ipHash: text('ip_hash').notNull(),
    kind: guestAttemptKindEnum('kind').notNull(),
    ok: boolean('ok').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'guest_access_attempt_room_fk', columns: [t.orgId, t.propertyId, t.roomId], foreignColumns: [room.orgId, room.propertyId, room.id] }),
    index('guest_access_attempt_room_idx').on(t.propertyId, t.roomId, t.createdAt),
    index('guest_access_attempt_ip_idx').on(t.propertyId, t.ipHash, t.createdAt),
  ],
);
