import type { RequisitionStatus, StockDepartment, StockMovementKind, StockUnit } from './model';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { expenseCategory, menuCategory, menuItem, orgMember } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { divRoundHalfUp } from '@/utils/money';
import { fromMilli } from '@/utils/quantity';
import { recipe, recipeLine, stockBalance, stockCount, stockItem, stockMovement, stockRequisition, stockRequisitionLine, store } from './schema';
import { foodCostBps, recipeCosts, unitCosts } from './service/recipes';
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
  /** What each store holds of it, 0 where it ran out; stores it has never been in are left out. */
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
  /** What each department took from each store and hasn't given back: what Return to store offers. */
  returnable: Array<{ storeId: string; department: StockDepartment; itemId: string; quantity: string }>;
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
      .where(and(
        eq(stockBalance.orgId, ctx.orgId),
        eq(stockBalance.propertyId, ctx.propertyId),
        // What a store holds, and what it held and ran out of (a count of an empty shelf moves nothing)
        sql`(${stockBalance.quantityMilli} > 0 or exists (select 1 from stock_movement m where m.property_id = ${stockBalance.propertyId} and m.item_id = ${stockBalance.itemId} and m.store_id = ${stockBalance.storeId}))`,
      ));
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
    const out = await tx
      .select({
        storeId: stockMovement.storeId,
        department: stockMovement.department,
        itemId: stockMovement.itemId,
        quantityMilli: sql<string>`(-sum(${stockMovement.quantityMilli}))::text`,
      })
      .from(stockMovement)
      .where(and(eq(stockMovement.orgId, ctx.orgId), eq(stockMovement.propertyId, ctx.propertyId), inArray(stockMovement.kind, ['issue', 'issue_return'])))
      .groupBy(stockMovement.storeId, stockMovement.department, stockMovement.itemId)
      .having(sql`sum(${stockMovement.quantityMilli}) < 0`);
    const returnable = out.map(row => ({ storeId: row.storeId, department: row.department!, itemId: row.itemId, quantity: fromMilli(BigInt(row.quantityMilli)) }));
    return { stores, items, categories, counts, movements, returnable };
  });
}

export type CountSheetView = {
  store: { id: string; name: string };
  /**
   * What the store holds or has held (ran out: expected 0), with what StayFlo expects; a switched-off item
   * only while it still holds some.
   */
  items: Array<{ id: string; name: string; nameNe: string | null; unit: StockUnit; expected: string }>;
  /** Active items never in this store, to add when the count finds one there. */
  others: Array<{ id: string; name: string; nameNe: string | null; unit: StockUnit }>;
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
      .select({
        id: stockItem.id,
        name: stockItem.name,
        nameNe: stockItem.nameNe,
        unit: stockItem.unit,
        isActive: stockItem.isActive,
        expected: sql<string>`coalesce(${stockBalance.quantityMilli}, 0)::text`,
        // Has stock ever moved here (an empty balance a count made, or a refusal left, doesn't count)
        moved: sql<boolean>`exists (select 1 from stock_movement m where m.property_id = ${stockItem.propertyId} and m.item_id = ${stockItem.id} and m.store_id = ${at.id})`,
      })
      .from(stockItem)
      .leftJoin(stockBalance, and(eq(stockBalance.itemId, stockItem.id), eq(stockBalance.storeId, at.id)))
      .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId)))
      .orderBy(asc(stockItem.name));
    return {
      store: at,
      items: rows
        .filter(row => BigInt(row.expected) > 0n || (row.isActive && row.moved))
        .map(row => ({ id: row.id, name: row.name, nameNe: row.nameNe, unit: row.unit, expected: fromMilli(BigInt(row.expected)) })),
      others: rows
        .filter(row => row.isActive && BigInt(row.expected) === 0n && !row.moved)
        .map(row => ({ id: row.id, name: row.name, nameNe: row.nameNe, unit: row.unit })),
    };
  });
}

// Kitchen requisitions and recipes (Unit 15.5, FR-28.5)

export type RequisitionRow = {
  id: string;
  storeId: string;
  store: string;
  status: RequisitionStatus;
  note: string | null;
  createdAt: string;
  requestedBy: string;
  /** The viewer asked for it, so may withdraw it while nothing is issued. */
  mine: boolean;
  closeReason: string | null;
  lines: Array<{ itemId: string; name: string; nameNe: string | null; unit: StockUnit; requested: string; issued: string }>;
};

export type RequisitionsView = {
  stores: Array<{ id: string; name: string; nameNe: string | null }>;
  /** Active items, with what each store holds, for asking and for issuing. */
  items: Array<{ id: string; name: string; nameNe: string | null; unit: StockUnit; held: Array<{ storeId: string; quantity: string }> }>;
  /** Waiting ones (open or part issued), oldest first. */
  waiting: RequisitionRow[];
  /** The last 20 issued or closed. */
  recent: RequisitionRow[];
};

const memberName = (userColumn: unknown) => sql<string>`coalesce((select coalesce(${orgMember.displayName}, ${orgMember.email}) from ${orgMember} where ${orgMember.orgId} = ${stockRequisition.orgId} and ${orgMember.userId} = ${userColumn} limit 1), '')`;

/** The kitchen's requests to the stores and what is needed to ask and to issue. */
export async function getRequisitions(ctx: TenantContext): Promise<RequisitionsView> {
  return withTenant(ctx, async (tx) => {
    const stores = await tx
      .select({ id: store.id, name: store.name, nameNe: store.nameNe })
      .from(store)
      .where(and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId), eq(store.isActive, true)))
      .orderBy(asc(store.name));
    const itemRows = await tx
      .select({ id: stockItem.id, name: stockItem.name, nameNe: stockItem.nameNe, unit: stockItem.unit })
      .from(stockItem)
      .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId), eq(stockItem.isActive, true)))
      .orderBy(asc(stockItem.name));
    const balances = await tx
      .select({ storeId: stockBalance.storeId, itemId: stockBalance.itemId, quantityMilli: stockBalance.quantityMilli })
      .from(stockBalance)
      .where(and(eq(stockBalance.orgId, ctx.orgId), eq(stockBalance.propertyId, ctx.propertyId), sql`${stockBalance.quantityMilli} > 0`));
    const items = itemRows.map(row => ({
      ...row,
      held: balances.filter(b => b.itemId === row.id).map(b => ({ storeId: b.storeId, quantity: fromMilli(b.quantityMilli) })),
    }));
    const columns = {
      id: stockRequisition.id,
      storeId: stockRequisition.storeId,
      store: store.name,
      status: stockRequisition.status,
      note: stockRequisition.note,
      createdAt: stockRequisition.createdAt,
      requestedById: stockRequisition.requestedBy,
      requestedBy: memberName(stockRequisition.requestedBy),
      closeReason: stockRequisition.closeReason,
    };
    const scope = and(eq(stockRequisition.orgId, ctx.orgId), eq(stockRequisition.propertyId, ctx.propertyId));
    const waitingRows = await tx
      .select(columns)
      .from(stockRequisition)
      .innerJoin(store, eq(store.id, stockRequisition.storeId))
      .where(and(scope, inArray(stockRequisition.status, ['open', 'part_issued'])))
      .orderBy(asc(stockRequisition.createdAt), asc(stockRequisition.id));
    const recentRows = await tx
      .select(columns)
      .from(stockRequisition)
      .innerJoin(store, eq(store.id, stockRequisition.storeId))
      .where(and(scope, or(eq(stockRequisition.status, 'issued'), eq(stockRequisition.status, 'closed'))))
      .orderBy(desc(sql`coalesce(${stockRequisition.closedAt}, ${stockRequisition.lastIssuedAt})`), desc(stockRequisition.id))
      .limit(20);
    const ids = [...waitingRows, ...recentRows].map(row => row.id);
    const lineRows = ids.length === 0
      ? []
      : await tx
          .select({
            requisitionId: stockRequisitionLine.requisitionId,
            itemId: stockRequisitionLine.itemId,
            name: stockItem.name,
            nameNe: stockItem.nameNe,
            unit: stockItem.unit,
            requestedMilli: stockRequisitionLine.requestedMilli,
            issuedMilli: stockRequisitionLine.issuedMilli,
          })
          .from(stockRequisitionLine)
          .innerJoin(stockItem, eq(stockItem.id, stockRequisitionLine.itemId))
          .where(inArray(stockRequisitionLine.requisitionId, ids))
          .orderBy(asc(stockRequisitionLine.sort));
    const shape = (row: (typeof waitingRows)[number]): RequisitionRow => ({
      id: row.id,
      storeId: row.storeId,
      store: row.store,
      status: row.status,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      requestedBy: row.requestedBy,
      mine: row.requestedById === ctx.userId,
      closeReason: row.closeReason,
      lines: lineRows.filter(line => line.requisitionId === row.id).map(line => ({
        itemId: line.itemId,
        name: line.name,
        nameNe: line.nameNe,
        unit: line.unit,
        requested: fromMilli(line.requestedMilli),
        issued: fromMilli(line.issuedMilli),
      })),
    });
    return { stores, items, waiting: waitingRows.map(shape), recent: recentRows.map(shape) };
  });
}

const toBps = (value: bigint | null) => (value === null ? null : Number(value));

export type DishCostRow = {
  menuItemId: string;
  name: string;
  nameNe: string | null;
  category: string;
  categoryNe: string | null;
  catering: boolean;
  isActive: boolean;
  priceMinor: string;
  /** null while it has no recipe. */
  recipe: { portions: number; costMinor: string; foodCostBps: number | null; incomplete: boolean; lines: number } | null;
};

export type RecipesView = {
  dishes: DishCostRow[];
  /** Items for the recipe sheet, with one unit's cost today (null before any came in). */
  items: Array<{ id: string; name: string; nameNe: string | null; unit: StockUnit; isActive: boolean; unitCostMinor: string | null }>;
  /** The dish the side sheet shows (`?item=`) and its recipe's lines. */
  open: { menuItemId: string; portions: number; lines: Array<{ itemId: string; quantity: string; costMinor: string | null }> } | null;
};

/** The menu's dishes with what a portion costs against its price, and one dish's recipe when chosen. */
export async function getRecipes(ctx: TenantContext, options: { menuItemId?: string | null } = {}): Promise<RecipesView> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ id: menuItem.id, name: menuItem.name, nameNe: menuItem.nameNe, category: menuCategory.name, categoryNe: menuCategory.nameNe, kind: menuCategory.kind, isActive: menuItem.isActive, priceMinor: menuItem.priceMinor })
      .from(menuItem)
      .innerJoin(menuCategory, eq(menuCategory.id, menuItem.categoryId))
      .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId)))
      .orderBy(asc(menuCategory.kind), asc(menuCategory.sort), asc(menuCategory.name), asc(menuItem.sort), asc(menuItem.name));
    const costs = await recipeCosts(tx, ctx);
    const dishes = rows
      .filter(row => row.isActive || costs.has(row.id))
      .map((row): DishCostRow => {
        const cost = costs.get(row.id);
        return {
          menuItemId: row.id,
          name: row.name,
          nameNe: row.nameNe,
          category: row.category,
          categoryNe: row.categoryNe,
          catering: row.kind === 'catering',
          isActive: row.isActive,
          priceMinor: row.priceMinor.toString(),
          recipe: cost
            ? { portions: cost.portions, costMinor: cost.costMinor.toString(), foodCostBps: toBps(foodCostBps(cost.costMinor, row.priceMinor)), incomplete: cost.incomplete, lines: cost.lines.length }
            : null,
        };
      });
    const itemRows = await tx
      .select({ id: stockItem.id, name: stockItem.name, nameNe: stockItem.nameNe, unit: stockItem.unit, isActive: stockItem.isActive })
      .from(stockItem)
      .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId)))
      .orderBy(asc(stockItem.name));
    const unit = await unitCosts(tx, ctx);
    const items = itemRows.map((row) => {
      const cost = unit.get(row.id);
      return { ...row, unitCostMinor: cost ? divRoundHalfUp(cost.valueMinor * 1000n, cost.quantityMilli).toString() : null };
    });
    let open: RecipesView['open'] = null;
    if (options.menuItemId && rows.some(row => row.id === options.menuItemId)) {
      const cost = costs.get(options.menuItemId);
      const lines = cost
        ? cost.lines
        : (await tx
            .select({ itemId: recipeLine.itemId, quantityMilli: recipeLine.quantityMilli })
            .from(recipeLine)
            .innerJoin(recipe, eq(recipe.id, recipeLine.recipeId))
            .where(eq(recipe.menuItemId, options.menuItemId))).map(line => ({ ...line, costMinor: null }));
      open = {
        menuItemId: options.menuItemId,
        portions: cost?.portions ?? 1,
        lines: lines.map(line => ({ itemId: line.itemId, quantity: fromMilli(line.quantityMilli), costMinor: line.costMinor === null ? null : line.costMinor.toString() })),
      };
    }
    return { dishes, items, open };
  });
}

/** For the menu (FR-28.5): each dish with a recipe, a portion's cost and its share of the price. */
export async function getDishCosts(ctx: TenantContext): Promise<Record<string, { costMinor: string; foodCostBps: number | null; incomplete: boolean }>> {
  return withTenant(ctx, async (tx) => {
    const costs = await recipeCosts(tx, ctx);
    if (costs.size === 0) {
      return {};
    }
    const prices = await tx
      .select({ id: menuItem.id, priceMinor: menuItem.priceMinor })
      .from(menuItem)
      .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId), inArray(menuItem.id, [...costs.keys()])));
    return Object.fromEntries(prices.map((row) => {
      const cost = costs.get(row.id)!;
      return [row.id, { costMinor: cost.costMinor.toString(), foodCostBps: toBps(foodCostBps(cost.costMinor, row.priceMinor)), incomplete: cost.incomplete }];
    }));
  });
}
