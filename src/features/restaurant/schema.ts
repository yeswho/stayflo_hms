// Restaurant tables (ARCHITECTURE §6.3 "Restaurant", PRD M20). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, foreignKey, integer, pgTable, smallint, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { chargeCode } from '../accounting/schema';
import { room } from '../inventory/schema';
import { property } from '../tenancy/schema';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdate(() => new Date()),
};

/** A section of the property's menu (FR-20.2), e.g. Breakfast or Drinks. Never deleted by the app: deactivated. */
export const menuCategory = pgTable(
  'menu_category',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'), // shown on the Nepali guest menu when set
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
