// Stores tables (stock; ARCHITECTURE §7.18, ADR-043, Unit 15.4). Imported by drizzle-kit through
// src/models/Schema.ts, so only relative or package imports here. The name `inventory` is room stock.
//
// A property keeps stores (places that hold stock) and stock items. Each item and store has one balance:
// quantity in thousandths of the item's unit and value in minor units, changed only by the movement
// service under a row lock. Every change is an append-only movement carrying its signed deltas and the
// balance after it, so any date's stock on hand is the sum of movements up to it. Valuation is moving
// average cost; the last unit out takes the rounding, so value reaches zero with quantity.
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { expenseCategory, journalEntry } from '../accounting/schema';
import { menuItem } from '../restaurant/schema';
import { property } from '../tenancy/schema';
import { REQUISITION_STATUSES, STOCK_DEPARTMENTS, STOCK_MOVEMENT_KINDS, STOCK_UNITS } from './model';

export const stockUnitEnum = pgEnum('stock_unit', STOCK_UNITS);
export const stockMovementKindEnum = pgEnum('stock_movement_kind', STOCK_MOVEMENT_KINDS);
export const stockDepartmentEnum = pgEnum('stock_department', STOCK_DEPARTMENTS);
export const stockRequisitionStatusEnum = pgEnum('stock_requisition_status', REQUISITION_STATUSES);

/** A place that holds stock: a main store, a bar, a housekeeping store. Switched off, never deleted. */
export const store = pgTable(
  'store',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    unique('store_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('store_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    check('store_name', sql`length(trim(${t.name})) between 2 and 60 and (${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 60)`),
  ],
);

/**
 * Something a store holds. Its expense category says which account its use is charged to (issues, waste
 * and count differences); `reorder_level_milli` flags it as low at or below that quantity (0: never).
 */
export const stockItem = pgTable(
  'stock_item',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    nameNe: text('name_ne'),
    unit: stockUnitEnum('unit').notNull(),
    expenseCategoryId: uuid('expense_category_id').notNull(),
    reorderLevelMilli: bigint('reorder_level_milli', { mode: 'bigint' }).default(sql`0`).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ columns: [t.orgId, t.propertyId], foreignColumns: [property.orgId, property.id] }),
    foreignKey({ name: 'stock_item_category_fk', columns: [t.orgId, t.propertyId, t.expenseCategoryId], foreignColumns: [expenseCategory.orgId, expenseCategory.propertyId, expenseCategory.id] }),
    unique('stock_item_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('stock_item_name_unique').on(t.propertyId, sql`lower(${t.name})`),
    index('stock_item_category_idx').on(t.expenseCategoryId),
    check('stock_item_name', sql`length(trim(${t.name})) between 2 and 80 and (${t.nameNe} is null or length(trim(${t.nameNe})) between 1 and 80)`),
    check('stock_item_reorder', sql`${t.reorderLevelMilli} between 0 and 9999999999`),
  ],
);

/**
 * What one store holds of one item now, in the property's currency. Written only by the movement service
 * with the row locked; never below zero, and no value without quantity.
 */
export const stockBalance = pgTable(
  'stock_balance',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    storeId: uuid('store_id').notNull(),
    itemId: uuid('item_id').notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).default(sql`0`).notNull(),
    valueMinor: bigint('value_minor', { mode: 'bigint' }).default(sql`0`).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    primaryKey({ columns: [t.storeId, t.itemId] }),
    foreignKey({ name: 'stock_balance_store_fk', columns: [t.orgId, t.propertyId, t.storeId], foreignColumns: [store.orgId, store.propertyId, store.id] }),
    foreignKey({ name: 'stock_balance_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    index('stock_balance_item_idx').on(t.itemId),
    check('stock_balance_not_negative', sql`${t.quantityMilli} >= 0 and ${t.valueMinor} >= 0 and (${t.quantityMilli} > 0 or ${t.valueMinor} = 0)`),
  ],
);

/**
 * A count of one store: what was there against what StayFlo expected, recorded in one go. Its differences
 * are posted as adjustment movements, valued at average cost and journaled, with the count's reason.
 */
export const stockCount = pgTable(
  'stock_count',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id').notNull(),
    reason: text('reason'),
    /** What the differences came to: stock found less stock missing. */
    differenceMinor: bigint('difference_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    businessDate: date('business_date').notNull(),
    journalEntryId: uuid('journal_entry_id'),
    countedBy: text('counted_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'stock_count_store_fk', columns: [t.orgId, t.propertyId, t.storeId], foreignColumns: [store.orgId, store.propertyId, store.id] }),
    foreignKey({ name: 'stock_count_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    unique('stock_count_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('stock_count_store_idx').on(t.propertyId, t.storeId, t.businessDate),
    check('stock_count_reason', sql`${t.reason} is null or length(trim(${t.reason})) between 1 and 300`),
  ],
);

/** One item of a count: expected is the balance when it was recorded, locked. */
export const stockCountLine = pgTable(
  'stock_count_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    countId: uuid('count_id').notNull(),
    itemId: uuid('item_id').notNull(),
    expectedMilli: bigint('expected_milli', { mode: 'bigint' }).notNull(),
    countedMilli: bigint('counted_milli', { mode: 'bigint' }).notNull(),
    /** The adjustment's value: positive for stock found, negative for stock missing. */
    valueMinor: bigint('value_minor', { mode: 'bigint' }).notNull(),
  },
  t => [
    primaryKey({ columns: [t.countId, t.itemId] }),
    foreignKey({ name: 'stock_count_line_count_fk', columns: [t.orgId, t.propertyId, t.countId], foreignColumns: [stockCount.orgId, stockCount.propertyId, stockCount.id] }),
    foreignKey({ name: 'stock_count_line_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    index('stock_count_line_item_idx').on(t.itemId),
    check('stock_count_line_quantities', sql`${t.expectedMilli} >= 0 and ${t.countedMilli} >= 0`),
  ],
);

/**
 * A department's request for stock from a store (Unit 15.5, FR-28.5): the kitchen asks, the storekeeper
 * issues it in one go or in parts (each part is issue movements naming it), or closes it with a reason.
 * Its status follows its lines; the service keeps them in step under a row lock.
 */
export const stockRequisition = pgTable(
  'stock_requisition',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id').notNull(),
    department: stockDepartmentEnum('department').default('kitchen').notNull(),
    status: stockRequisitionStatusEnum('status').default('open').notNull(),
    note: text('note'),
    businessDate: date('business_date').notNull(),
    requestedBy: text('requested_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastIssuedAt: timestamp('last_issued_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    closedBy: text('closed_by'),
    closeReason: text('close_reason'),
  },
  t => [
    foreignKey({ name: 'stock_requisition_store_fk', columns: [t.orgId, t.propertyId, t.storeId], foreignColumns: [store.orgId, store.propertyId, store.id] }),
    unique('stock_requisition_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    index('stock_requisition_status_idx').on(t.propertyId, t.status, t.createdAt),
    check('stock_requisition_note', sql`${t.note} is null or length(trim(${t.note})) between 1 and 300`),
    check('stock_requisition_closed', sql`(${t.status} = 'closed') = (${t.closedAt} is not null) and (${t.closedAt} is null) = (${t.closedBy} is null) and (${t.closedAt} is null) = (${t.closeReason} is null) and (${t.closeReason} is null or length(trim(${t.closeReason})) between 2 and 200)`),
    check('stock_requisition_issued', sql`${t.status} not in ('part_issued', 'issued') or ${t.lastIssuedAt} is not null`),
  ],
);

/** One item of a requisition: how much was asked for and how much has been issued so far. */
export const stockRequisitionLine = pgTable(
  'stock_requisition_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    requisitionId: uuid('requisition_id').notNull(),
    itemId: uuid('item_id').notNull(),
    requestedMilli: bigint('requested_milli', { mode: 'bigint' }).notNull(),
    issuedMilli: bigint('issued_milli', { mode: 'bigint' }).default(sql`0`).notNull(),
    sort: integer('sort').default(0).notNull(),
  },
  t => [
    primaryKey({ columns: [t.requisitionId, t.itemId] }),
    foreignKey({ name: 'stock_requisition_line_requisition_fk', columns: [t.orgId, t.propertyId, t.requisitionId], foreignColumns: [stockRequisition.orgId, stockRequisition.propertyId, stockRequisition.id] }),
    foreignKey({ name: 'stock_requisition_line_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    check('stock_requisition_line_quantities', sql`${t.requestedMilli} > 0 and ${t.issuedMilli} between 0 and ${t.requestedMilli}`),
  ],
);

/**
 * Every change to a balance, never edited or deleted: a mistake is a new movement. Deltas are signed (in
 * positive, out negative) and the balance after the movement is kept with it. A transfer is two rows with
 * one `transfer_id`; a receipt or return names the bill it came from (`bill_id`, the payables feature's,
 * without a foreign key, because payables depends on stores).
 */
export const stockMovement = pgTable(
  'stock_movement',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    storeId: uuid('store_id').notNull(),
    itemId: uuid('item_id').notNull(),
    kind: stockMovementKindEnum('kind').notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    valueMinor: bigint('value_minor', { mode: 'bigint' }).notNull(),
    balanceQuantityMilli: bigint('balance_quantity_milli', { mode: 'bigint' }).notNull(),
    balanceValueMinor: bigint('balance_value_minor', { mode: 'bigint' }).notNull(),
    currency: text('currency').notNull(),
    department: stockDepartmentEnum('department'),
    reason: text('reason'),
    transferId: uuid('transfer_id'),
    countId: uuid('count_id'),
    billId: uuid('bill_id'),
    journalEntryId: uuid('journal_entry_id'),
    /** The requisition an issue fills (Unit 15.5). */
    requisitionId: uuid('requisition_id'),
    businessDate: date('business_date').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  t => [
    foreignKey({ name: 'stock_movement_requisition_fk', columns: [t.orgId, t.propertyId, t.requisitionId], foreignColumns: [stockRequisition.orgId, stockRequisition.propertyId, stockRequisition.id] }),
    foreignKey({ name: 'stock_movement_store_fk', columns: [t.orgId, t.propertyId, t.storeId], foreignColumns: [store.orgId, store.propertyId, store.id] }),
    foreignKey({ name: 'stock_movement_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    foreignKey({ name: 'stock_movement_count_fk', columns: [t.orgId, t.propertyId, t.countId], foreignColumns: [stockCount.orgId, stockCount.propertyId, stockCount.id] }),
    foreignKey({ name: 'stock_movement_journal_fk', columns: [t.orgId, t.propertyId, t.journalEntryId], foreignColumns: [journalEntry.orgId, journalEntry.propertyId, journalEntry.id] }),
    index('stock_movement_item_idx').on(t.propertyId, t.itemId, t.createdAt),
    index('stock_movement_date_idx').on(t.propertyId, t.businessDate),
    index('stock_movement_bill_idx').on(t.billId),
    check('stock_movement_direction', sql`case
      when ${t.kind}::text in ('receipt', 'opening', 'transfer_in', 'issue_return') then ${t.quantityMilli} > 0 and ${t.valueMinor} >= 0
      when ${t.kind} in ('issue', 'transfer_out', 'waste', 'return') then ${t.quantityMilli} < 0 and ${t.valueMinor} <= 0
      else ${t.quantityMilli} <> 0 and sign(${t.valueMinor}) in (0, sign(${t.quantityMilli}))
    end`),
    check('stock_movement_balance', sql`${t.balanceQuantityMilli} >= 0 and ${t.balanceValueMinor} >= 0 and (${t.balanceQuantityMilli} > 0 or ${t.balanceValueMinor} = 0)`),
    check('stock_movement_department', sql`(${t.kind}::text in ('issue', 'issue_return')) = (${t.department} is not null)`),
    check('stock_movement_reason', sql`(${t.reason} is null or length(trim(${t.reason})) between 1 and 300) and (${t.kind} not in ('waste', 'adjustment') or ${t.reason} is not null)`),
    check('stock_movement_transfer', sql`(${t.kind} in ('transfer_out', 'transfer_in')) = (${t.transferId} is not null)`),
    check('stock_movement_count', sql`(${t.kind} = 'adjustment') = (${t.countId} is not null)`),
    check('stock_movement_bill', sql`(${t.kind} in ('receipt', 'return')) = (${t.billId} is not null)`),
    check('stock_movement_requisition', sql`${t.requisitionId} is null or ${t.kind} = 'issue'`),
  ],
);

/**
 * A menu item's recipe (Unit 15.5, FR-28.5): the stock a batch uses and the portions it makes. For costing
 * only: the dish's cost at today's average costs, and the kitchen's expected use in the food cost report. A
 * sale never moves stock. Its lines are replaced on each save.
 */
export const recipe = pgTable(
  'recipe',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    id: uuid('id').defaultRandom().primaryKey(),
    menuItemId: uuid('menu_item_id').notNull(),
    portions: integer('portions').default(1).notNull(),
    updatedBy: text('updated_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  },
  t => [
    foreignKey({ name: 'recipe_menu_item_fk', columns: [t.orgId, t.propertyId, t.menuItemId], foreignColumns: [menuItem.orgId, menuItem.propertyId, menuItem.id] }),
    unique('recipe_org_property_id_unique').on(t.orgId, t.propertyId, t.id),
    uniqueIndex('recipe_menu_item_unique').on(t.menuItemId),
    check('recipe_portions', sql`${t.portions} between 1 and 1000`),
  ],
);

/** One stock item of a recipe, in thousandths of the item's unit for the whole batch. */
export const recipeLine = pgTable(
  'recipe_line',
  {
    orgId: text('org_id').notNull(),
    propertyId: uuid('property_id').notNull(),
    recipeId: uuid('recipe_id').notNull(),
    itemId: uuid('item_id').notNull(),
    quantityMilli: bigint('quantity_milli', { mode: 'bigint' }).notNull(),
    sort: integer('sort').default(0).notNull(),
  },
  t => [
    primaryKey({ columns: [t.recipeId, t.itemId] }),
    foreignKey({ name: 'recipe_line_recipe_fk', columns: [t.orgId, t.propertyId, t.recipeId], foreignColumns: [recipe.orgId, recipe.propertyId, recipe.id] }).onDelete('cascade'),
    foreignKey({ name: 'recipe_line_item_fk', columns: [t.orgId, t.propertyId, t.itemId], foreignColumns: [stockItem.orgId, stockItem.propertyId, stockItem.id] }),
    index('recipe_line_item_idx').on(t.itemId),
    check('recipe_line_quantity', sql`${t.quantityMilli} > 0`),
  ],
);
