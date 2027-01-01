import type { StockDepartment, StockMovementKind, StockUnit } from './model';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { expenseCategory, orgMember } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { fromMilli } from '@/utils/quantity';
import { stockBalance, stockCount, stockItem, stockMovement, store } from './schema';
import 'server-only';

// Stores reads (Unit 15.4, FR-28.4). Money crosses to the page as minor units in strings (bigint isn't JSON);
// quantities as short decimals of the item's unit.

type StoreRow = { id: string; name: string; nameNe: string | null; isActive: boolean };

export type StockItemRow = {
  id: string;
  name: string;
  nameNe: string | null;
  unit: StockUnit;
  expenseCategoryId: string;
  category: string;
  categoryNe: string | null;
  reorderLevel: string;
  isActive: boolean;
  /** What each store holds of it (stores holding nothing are left out). */
  held: Array<{ storeId: string; quantity: string; valueMinor: string }>;
  quantity: string;
  valueMinor: string;
  /** At or below its reorder level, across every store. */
  low: boolean;
};

type CountRow = { id: string; store: string; businessDate: string; lines: number; differenceMinor: string; reason: string | null; countedBy: string };

type MovementRow = {
  id: string;
  businessDate: string;
  store: string;
  kind: StockMovementKind;
  department: StockDepartment | null;
  quantity: string;
  valueMinor: string;
  balance: string;
  reason: string | null;
  by: string;
};

export type StoresView = {
  stores: StoreRow[];
  items: StockItemRow[];
  categories: Array<{ id: string; name: string; nameNe: string | null }>;
  counts: CountRow[];
  /** The item whose movements the side sheet shows (`?item=`), newest first. */
  movements: { itemId: string; rows: MovementRow[] } | null;
};

const staffName = sql<string>`coalesce((select coalesce(${orgMember.displayName}, ${orgMember.email}) from ${orgMember} where ${orgMember.orgId} = ${stockMovement.orgId} and ${orgMember.userId} = ${stockMovement.createdBy} limit 1), '')`;

/** Operations → Stores: stores, items with what each store holds, recent counts, and one item's movements. */
export async function getStores(ctx: TenantContext, options: { itemId?: string | null } = {}): Promise<StoresView> {
  return withTenant(ctx, async (tx) => {
    const scope = and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId));
    const stores = await tx.select({ id: store.id, name: store.name, nameNe: store.nameNe, isActive: store.isActive }).from(store).where(scope).orderBy(asc(store.name));
    const itemRows = await tx
      .select({
        id: stockItem.id,
        name: stockItem.name,
        nameNe: stockItem.nameNe,
        unit: stockItem.unit,
        expenseCategoryId: stockItem.expenseCategoryId,
        category: expenseCategory.name,
        categoryNe: expenseCategory.nameNe,
        reorderLevelMilli: stockItem.reorderLevelMilli,
        isActive: stockItem.isActive,
      })
      .from(stockItem)
      .innerJoin(expenseCategory, eq(expenseCategory.id, stockItem.expenseCategoryId))
      .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId)))
      .orderBy(asc(stockItem.name));
    const balances = await tx
      .select({ storeId: stockBalance.storeId, itemId: stockBalance.itemId, quantityMilli: stockBalance.quantityMilli, valueMinor: stockBalance.valueMinor })
      .from(stockBalance)
      .where(and(eq(stockBalance.orgId, ctx.orgId), eq(stockBalance.propertyId, ctx.propertyId), sql`${stockBalance.quantityMilli} > 0`));
    const items = itemRows.map((row) => {
      const mine = balances.filter(balance => balance.itemId === row.id);
      const quantityMilli = mine.reduce((sum, balance) => sum + balance.quantityMilli, 0n);
      const valueMinor = mine.reduce((sum, balance) => sum + balance.valueMinor, 0n);
      return {
        id: row.id,
        name: row.name,
        nameNe: row.nameNe,
        unit: row.unit,
        expenseCategoryId: row.expenseCategoryId,
        category: row.category,
        categoryNe: row.categoryNe,
        reorderLevel: fromMilli(row.reorderLevelMilli),
        isActive: row.isActive,
        held: mine.map(balance => ({ storeId: balance.storeId, quantity: fromMilli(balance.quantityMilli), valueMinor: balance.valueMinor.toString() })),
        quantity: fromMilli(quantityMilli),
        valueMinor: valueMinor.toString(),
        low: row.isActive && row.reorderLevelMilli > 0n && quantityMilli <= row.reorderLevelMilli,
      };
    });
    const categories = await tx
      .select({ id: expenseCategory.id, name: expenseCategory.name, nameNe: expenseCategory.nameNe })
      .from(expenseCategory)
      .where(and(eq(expenseCategory.orgId, ctx.orgId), eq(expenseCategory.propertyId, ctx.propertyId), eq(expenseCategory.isActive, true)))
      .orderBy(asc(expenseCategory.sortOrder), asc(expenseCategory.name));
    const counts = await tx
      .select({
        id: stockCount.id,
        store: store.name,
        businessDate: stockCount.businessDate,
        lines: sql<number>`(select count(*)::int from stock_count_line l where l.count_id = ${stockCount.id})`.mapWith(Number),
        differenceMinor: sql<string>`${stockCount.differenceMinor}::text`,
        reason: stockCount.reason,
        countedBy: sql<string>`coalesce((select coalesce(${orgMember.displayName}, ${orgMember.email}) from ${orgMember} where ${orgMember.orgId} = ${stockCount.orgId} and ${orgMember.userId} = ${stockCount.countedBy} limit 1), '')`,
      })
      .from(stockCount)
      .innerJoin(store, eq(store.id, stockCount.storeId))
      .where(and(eq(stockCount.orgId, ctx.orgId), eq(stockCount.propertyId, ctx.propertyId)))
      .orderBy(desc(stockCount.createdAt))
      .limit(10);
    let movements: StoresView['movements'] = null;
    if (options.itemId && items.some(item => item.id === options.itemId)) {
      const rows = await tx
        .select({
          id: stockMovement.id,
          businessDate: stockMovement.businessDate,
          store: store.name,
          kind: stockMovement.kind,
          department: stockMovement.department,
          quantityMilli: stockMovement.quantityMilli,
          valueMinor: stockMovement.valueMinor,
          balanceMilli: stockMovement.balanceQuantityMilli,
          reason: stockMovement.reason,
          by: staffName,
        })
        .from(stockMovement)
        .innerJoin(store, eq(store.id, stockMovement.storeId))
        .where(and(eq(stockMovement.orgId, ctx.orgId), eq(stockMovement.propertyId, ctx.propertyId), eq(stockMovement.itemId, options.itemId)))
        .orderBy(desc(stockMovement.createdAt), desc(stockMovement.id))
        .limit(50);
      movements = {
        itemId: options.itemId,
        rows: rows.map(row => ({
          id: row.id,
          businessDate: row.businessDate,
          store: row.store,
          kind: row.kind,
          department: row.department,
          quantity: fromMilli(row.quantityMilli),
          valueMinor: row.valueMinor.toString(),
          balance: fromMilli(row.balanceMilli),
          reason: row.reason,
          by: row.by,
        })),
      };
    }
    return { stores, items, categories, counts, movements };
  });
}

export type CountSheetView = {
  store: { id: string; name: string };
  /** Every active item, and any switched-off one the store still holds, with what StayFlo expects. */
  items: Array<{ id: string; name: string; nameNe: string | null; unit: StockUnit; expected: string }>;
};

/** The count screen of one active store, or null when there is none. */
export async function getCountSheet(ctx: TenantContext, storeId: string): Promise<CountSheetView | null> {
  return withTenant(ctx, async (tx) => {
    const [at] = await tx
      .select({ id: store.id, name: store.name })
      .from(store)
      .where(and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId), eq(store.id, storeId), eq(store.isActive, true)));
    if (!at) {
      return null;
    }
    const rows = await tx
      .select({ id: stockItem.id, name: stockItem.name, nameNe: stockItem.nameNe, unit: stockItem.unit, isActive: stockItem.isActive, expected: sql<string>`coalesce(${stockBalance.quantityMilli}, 0)::text` })
      .from(stockItem)
      .leftJoin(stockBalance, and(eq(stockBalance.itemId, stockItem.id), eq(stockBalance.storeId, at.id)))
      .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId)))
      .orderBy(asc(stockItem.name));
    return {
      store: at,
      items: rows
        .filter(row => row.isActive || BigInt(row.expected) > 0n)
        .map(row => ({ id: row.id, name: row.name, nameNe: row.nameNe, unit: row.unit, expected: fromMilli(BigInt(row.expected)) })),
    };
  });
}
