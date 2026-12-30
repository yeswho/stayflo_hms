import type {
  CreateMenuCategoryData,
  CreateMenuItemData,
  SetAvailabilityData,
  SetMenuActiveData,
  UpdateMenuCategoryData,
  UpdateMenuItemData,
} from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, count, eq, ne, sql } from 'drizzle-orm';
import { chargeCode } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { toDecimalString, toMinor } from '@/utils/money';
import { menuCategory, menuItem } from '../schema';
import 'server-only';

// The property's menu (PRD FR-20.2, Unit 5.2). Every query filters by org and property; RLS backs up the
// org filter. Nothing is deleted: kitchen orders (Unit 5.4) keep their own snapshot of an item, and a
// deactivated item simply leaves the guest menu.

type Audit = (entry: AuditEntry) => Promise<void>;

const scoped = <T extends typeof menuCategory | typeof menuItem>(table: T, ctx: TenantContext) =>
  and(eq(table.orgId, ctx.orgId), eq(table.propertyId, ctx.propertyId));

const notFound = (what: 'menu category' | 'menu item') =>
  new DomainError('NOT_FOUND', `This ${what} does not exist at this property.`);

/** Field-by-field differences, for the audit log. */
function diff<T extends Record<string, unknown>>(before: T, after: Partial<T>) {
  const changed = (Object.keys(after) as (keyof T)[]).filter(key => before[key] !== after[key]);
  return {
    before: Object.fromEntries(changed.map(key => [key, before[key]])),
    after: Object.fromEntries(changed.map(key => [key, after[key]])),
  };
}

async function assertNameFree(ctx: TenantContext, tx: DbExecutor, name: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: menuCategory.id })
    .from(menuCategory)
    .where(and(scoped(menuCategory, ctx), sql`lower(${menuCategory.name}) = lower(${name})`, exceptId ? ne(menuCategory.id, exceptId) : undefined));
  if (taken) {
    throw new DomainError('CONFLICT', 'Another menu category already has this name.', { fieldErrors: { name: ['taken'] } });
  }
}

/** `tag`: what an import (Unit 6.4) passes so a rollback can find what it created. */
export type ImportTag = { importBatchId?: string };

export async function createCategory(ctx: TenantContext, tx: DbExecutor, input: CreateMenuCategoryData, audit: Audit, tag: ImportTag = {}) {
  await assertNameFree(ctx, tx, input.name);
  const [created] = await tx
    .insert(menuCategory)
    .values({ ...input, orgId: ctx.orgId, propertyId: ctx.propertyId, importBatchId: tag.importBatchId ?? null })
    .returning({ id: menuCategory.id });
  await audit({ action: 'menu_category.created', entityType: 'menu_category', entityId: created!.id, after: input });
  return { id: created!.id };
}

export async function updateCategory(ctx: TenantContext, tx: DbExecutor, input: UpdateMenuCategoryData, audit: Audit) {
  const { id, ...fields } = input;
  const [before] = await tx
    .select({ name: menuCategory.name, nameNe: menuCategory.nameNe, kind: menuCategory.kind, sort: menuCategory.sort })
    .from(menuCategory)
    .where(and(scoped(menuCategory, ctx), eq(menuCategory.id, id)))
    .for('update');
  if (!before) {
    throw notFound('menu category');
  }
  await assertNameFree(ctx, tx, fields.name, id);
  await tx.update(menuCategory).set(fields).where(and(scoped(menuCategory, ctx), eq(menuCategory.id, id)));
  await audit({ action: 'menu_category.updated', entityType: 'menu_category', entityId: id, ...diff(before, fields) });
  return { id };
}

/** A category can be switched off only once none of its items is still active. */
export async function setCategoryActive(ctx: TenantContext, tx: DbExecutor, input: SetMenuActiveData, audit: Audit) {
  const [category] = await tx
    .select({ isActive: menuCategory.isActive })
    .from(menuCategory)
    .where(and(scoped(menuCategory, ctx), eq(menuCategory.id, input.id)))
    .for('update');
  if (!category) {
    throw notFound('menu category');
  }
  if (!input.active) {
    const [items] = await tx
      .select({ n: count() })
      .from(menuItem)
      .where(and(scoped(menuItem, ctx), eq(menuItem.categoryId, input.id), eq(menuItem.isActive, true)));
    if ((items?.n ?? 0) > 0) {
      throw new DomainError('CONFLICT', 'Switch off or move this category\'s items first.', { fieldErrors: { id: ['has_items'] } });
    }
  }
  await tx.update(menuCategory).set({ isActive: input.active }).where(and(scoped(menuCategory, ctx), eq(menuCategory.id, input.id)));
  await audit({ action: input.active ? 'menu_category.reactivated' : 'menu_category.deactivated', entityType: 'menu_category', entityId: input.id, before: { isActive: category.isActive }, after: { isActive: input.active } });
  return { id: input.id };
}

/** The item's category must belong to the property and be active. */
async function assertCategoryOpen(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [category] = await tx
    .select({ isActive: menuCategory.isActive })
    .from(menuCategory)
    .where(and(scoped(menuCategory, ctx), eq(menuCategory.id, id)));
  if (!category) {
    throw new DomainError('VALIDATION_ERROR', 'That menu category does not exist at this property.', { fieldErrors: { categoryId: ['not_found'] } });
  }
  if (!category.isActive) {
    throw new DomainError('CONFLICT', 'That menu category is switched off.', { fieldErrors: { categoryId: ['inactive'] } });
  }
}

/** Menu items bill under an active food-and-beverage charge code, so its taxes apply on delivery. */
async function assertChargeCode(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [code] = await tx
    .select({ category: chargeCode.category, isActive: chargeCode.isActive })
    .from(chargeCode)
    .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.id, id)));
  if (!code) {
    throw new DomainError('VALIDATION_ERROR', 'That charge code does not exist at this property.', { fieldErrors: { chargeCodeId: ['not_found'] } });
  }
  if (code.category !== 'fnb') {
    throw new DomainError('VALIDATION_ERROR', 'Menu items use a food and beverage charge code.', { fieldErrors: { chargeCodeId: ['not_fnb'] } });
  }
  if (!code.isActive) {
    throw new DomainError('VALIDATION_ERROR', 'That charge code is switched off.', { fieldErrors: { chargeCodeId: ['inactive'] } });
  }
}

async function assertCodeFree(ctx: TenantContext, tx: DbExecutor, code: string | null, exceptId?: string) {
  if (code === null) {
    return;
  }
  const [taken] = await tx
    .select({ id: menuItem.id })
    .from(menuItem)
    .where(and(scoped(menuItem, ctx), eq(menuItem.code, code), exceptId ? ne(menuItem.id, exceptId) : undefined));
  if (taken) {
    throw new DomainError('CONFLICT', 'Another menu item already uses this code.', { fieldErrors: { code: ['taken'] } });
  }
}

function priceMinor(ctx: TenantContext, price: string) {
  try {
    return toMinor(price, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Too many decimal places for this currency.', { fieldErrors: { price: ['decimals'] } });
  }
}

async function checkItem(ctx: TenantContext, tx: DbExecutor, input: CreateMenuItemData, exceptId?: string) {
  await assertCategoryOpen(ctx, tx, input.categoryId);
  await assertChargeCode(ctx, tx, input.chargeCodeId);
  await assertCodeFree(ctx, tx, input.code, exceptId);
  const { price, ...fields } = input;
  return { ...fields, priceMinor: priceMinor(ctx, price) };
}

export async function createItem(ctx: TenantContext, tx: DbExecutor, input: CreateMenuItemData, audit: Audit, tag: ImportTag = {}) {
  const values = await checkItem(ctx, tx, input);
  const [created] = await tx
    .insert(menuItem)
    .values({ ...values, currency: ctx.currency, orgId: ctx.orgId, propertyId: ctx.propertyId, importBatchId: tag.importBatchId ?? null })
    .returning({ id: menuItem.id });
  await audit({ action: 'menu_item.created', entityType: 'menu_item', entityId: created!.id, after: { ...input, currency: ctx.currency } });
  return { id: created!.id };
}

export async function updateItem(ctx: TenantContext, tx: DbExecutor, input: UpdateMenuItemData, audit: Audit) {
  const { id, ...fields } = input;
  const [before] = await tx
    .select({
      categoryId: menuItem.categoryId,
      code: menuItem.code,
      name: menuItem.name,
      nameNe: menuItem.nameNe,
      description: menuItem.description,
      descriptionNe: menuItem.descriptionNe,
      chargeCodeId: menuItem.chargeCodeId,
      priceMinor: menuItem.priceMinor,
      currency: menuItem.currency,
      avgPrepMinutes: menuItem.avgPrepMinutes,
      isVeg: menuItem.isVeg,
      sort: menuItem.sort,
    })
    .from(menuItem)
    .where(and(scoped(menuItem, ctx), eq(menuItem.id, id)))
    .for('update');
  if (!before) {
    throw notFound('menu item');
  }
  const { priceMinor: newPrice, ...rest } = await checkItem(ctx, tx, fields, id);
  await tx.update(menuItem).set({ ...rest, priceMinor: newPrice }).where(and(scoped(menuItem, ctx), eq(menuItem.id, id)));

  // Prices are logged as decimal strings (bigint isn't JSON)
  const { priceMinor: oldPrice, currency, ...was } = before;
  const changes = diff({ ...was, price: toDecimalString(oldPrice, currency) }, { ...rest, price: toDecimalString(newPrice, ctx.currency) });
  await audit({ action: 'menu_item.updated', entityType: 'menu_item', entityId: id, ...changes });
  return { id };
}

async function lockItem(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [item] = await tx
    .select({ isActive: menuItem.isActive, isAvailable: menuItem.isAvailable, categoryId: menuItem.categoryId })
    .from(menuItem)
    .where(and(scoped(menuItem, ctx), eq(menuItem.id, id)))
    .for('update');
  if (!item) {
    throw notFound('menu item');
  }
  return item;
}

/** Off takes the item off the menu for good (until reactivated); its category must be active to come back. */
export async function setItemActive(ctx: TenantContext, tx: DbExecutor, input: SetMenuActiveData, audit: Audit) {
  const item = await lockItem(ctx, tx, input.id);
  if (input.active) {
    await assertCategoryOpen(ctx, tx, item.categoryId);
  }
  await tx.update(menuItem).set({ isActive: input.active }).where(and(scoped(menuItem, ctx), eq(menuItem.id, input.id)));
  await audit({ action: input.active ? 'menu_item.reactivated' : 'menu_item.deactivated', entityType: 'menu_item', entityId: input.id, before: { isActive: item.isActive }, after: { isActive: input.active } });
  return { id: input.id };
}

/** Sold out or back on: a kitchen switch that leaves the rest of the item alone (menu.availability). */
export async function setAvailability(ctx: TenantContext, tx: DbExecutor, input: SetAvailabilityData, audit: Audit) {
  const item = await lockItem(ctx, tx, input.id);
  if (!item.isActive) {
    throw new DomainError('CONFLICT', 'This menu item is switched off.', { fieldErrors: { id: ['inactive'] } });
  }
  await tx.update(menuItem).set({ isAvailable: input.available }).where(and(scoped(menuItem, ctx), eq(menuItem.id, input.id)));
  await audit({ action: input.available ? 'menu_item.available' : 'menu_item.sold_out', entityType: 'menu_item', entityId: input.id, before: { isAvailable: item.isAvailable }, after: { isAvailable: input.available } });
  return { id: input.id, available: input.available };
}
