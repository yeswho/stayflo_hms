import type { SaveStockItemData, SaveStoreData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, gt, ne, sql } from 'drizzle-orm';
import { expenseCategory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { fromMilli, toMilli } from '@/utils/quantity';
import { stockBalance, stockItem, stockMovement, store } from '../schema';
import 'server-only';

// Stores and stock items (Unit 15.4, FR-28.4), with `stores.manage`. Both are switched off, never deleted:
// movements keep pointing at them. A store holding stock can't be switched off, and an item's unit can't
// change once it has moved (its quantities would mean something else).

type Audit = (entry: AuditEntry) => Promise<void>;

const invalid = (field: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [field]: [reason] } });

export async function saveStore(ctx: TenantContext, tx: DbExecutor, input: SaveStoreData, audit: Audit) {
  const [taken] = await tx
    .select({ id: store.id })
    .from(store)
    .where(and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId), sql`lower(${store.name}) = lower(${input.name})`, input.id ? ne(store.id, input.id) : undefined));
  if (taken) {
    throw invalid('name', 'taken', 'Another store already has this name.', 'CONFLICT');
  }
  const values = { name: input.name, nameNe: input.nameNe, isActive: input.isActive };
  if (!input.id) {
    const [created] = await tx.insert(store).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values }).returning({ id: store.id });
    await audit({ action: 'stores.store.save', entityType: 'store', entityId: created!.id, after: values });
    return { id: created!.id };
  }
  const [current] = await tx
    .select()
    .from(store)
    .where(and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId), eq(store.id, input.id)))
    .for('update');
  if (!current) {
    throw invalid('id', 'not_found', 'There is no such store at this property.', 'NOT_FOUND');
  }
  if (current.isActive && !input.isActive) {
    const [holding] = await tx
      .select({ itemId: stockBalance.itemId })
      .from(stockBalance)
      .where(and(eq(stockBalance.orgId, ctx.orgId), eq(stockBalance.storeId, input.id), gt(stockBalance.quantityMilli, 0n)))
      .limit(1);
    if (holding) {
      throw invalid('isActive', 'holds_stock', 'This store still holds stock: issue, move or write it off first.', 'CONFLICT');
    }
  }
  await tx.update(store).set(values).where(eq(store.id, input.id));
  await audit({ action: 'stores.store.save', entityType: 'store', entityId: input.id, before: { name: current.name, nameNe: current.nameNe, isActive: current.isActive }, after: values });
  return { id: input.id };
}

export async function saveStockItem(ctx: TenantContext, tx: DbExecutor, input: SaveStockItemData, audit: Audit) {
  const [category] = await tx
    .select({ isActive: expenseCategory.isActive })
    .from(expenseCategory)
    .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.id, input.expenseCategoryId)));
  if (!category?.isActive) {
    throw invalid('expenseCategoryId', 'not_found', 'Choose an active expense category.');
  }
  const [taken] = await tx
    .select({ id: stockItem.id })
    .from(stockItem)
    .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId), sql`lower(${stockItem.name}) = lower(${input.name})`, input.id ? ne(stockItem.id, input.id) : undefined));
  if (taken) {
    throw invalid('name', 'taken', 'Another item already has this name.', 'CONFLICT');
  }
  const reorderLevelMilli = toMilli(input.reorderLevel);
  const values = { name: input.name, nameNe: input.nameNe, unit: input.unit, expenseCategoryId: input.expenseCategoryId, reorderLevelMilli, isActive: input.isActive };
  const logged = { ...values, reorderLevelMilli: undefined, reorderLevel: fromMilli(reorderLevelMilli) };
  if (!input.id) {
    const [created] = await tx.insert(stockItem).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...values }).returning({ id: stockItem.id });
    await audit({ action: 'stores.item.save', entityType: 'stock_item', entityId: created!.id, after: logged });
    return { id: created!.id };
  }
  const [current] = await tx
    .select()
    .from(stockItem)
    .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId), eq(stockItem.id, input.id)))
    .for('update');
  if (!current) {
    throw invalid('id', 'not_found', 'There is no such item at this property.', 'NOT_FOUND');
  }
  if (current.unit !== input.unit) {
    const [moved] = await tx.select({ id: stockMovement.id }).from(stockMovement).where(and(eq(stockMovement.orgId, ctx.orgId), eq(stockMovement.itemId, input.id))).limit(1);
    if (moved) {
      throw invalid('unit', 'moved', 'This item has stock movements, so its unit can\'t change.', 'CONFLICT');
    }
  }
  await tx.update(stockItem).set(values).where(eq(stockItem.id, input.id));
  await audit({
    action: 'stores.item.save',
    entityType: 'stock_item',
    entityId: input.id,
    before: { name: current.name, nameNe: current.nameNe, unit: current.unit, expenseCategoryId: current.expenseCategoryId, reorderLevel: fromMilli(current.reorderLevelMilli), isActive: current.isActive },
    after: logged,
  });
  return { id: input.id };
}

/**
 * What a vendor's bill line can receive into (Unit 15.4): active items and active stores, by name. Empty
 * until the property sets its stores up.
 */
export async function stockChoices(tx: DbExecutor, scope: { orgId: string; propertyId: string }) {
  const items = await tx
    .select({ id: stockItem.id, name: stockItem.name, nameNe: stockItem.nameNe, unit: stockItem.unit })
    .from(stockItem)
    .where(and(eq(stockItem.orgId, scope.orgId), eq(stockItem.propertyId, scope.propertyId), eq(stockItem.isActive, true)))
    .orderBy(stockItem.name);
  const stores = await tx
    .select({ id: store.id, name: store.name, nameNe: store.nameNe })
    .from(store)
    .where(and(eq(store.orgId, scope.orgId), eq(store.propertyId, scope.propertyId), eq(store.isActive, true)))
    .orderBy(store.name);
  return stores.length === 0 ? { items: [], stores: [] } : { items, stores };
}
