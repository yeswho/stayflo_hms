import type { SaveRecipeData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { menuItem } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { divRoundHalfUp } from '@/utils/money';
import { toMilli } from '@/utils/quantity';
import { recipe, recipeLine, stockBalance, stockItem, stockMovement } from '../schema';
import 'server-only';

// Recipes and food cost (Unit 15.5, ADR-043, FR-28.5). A recipe is the stock a batch of a menu item uses
// and the portions it makes; it is for costing only, so a sale never moves stock. A dish costs its recipe at
// today's average costs (an item no store holds at its last cost in), divided by its portions.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR') =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason] } });

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** Saves a menu item's recipe, replacing its lines; no lines removes it. */
export async function saveRecipe(ctx: TenantContext, tx: DbExecutor, input: SaveRecipeData, audit: Audit) {
  const [dish] = await tx
    .select({ id: menuItem.id, name: menuItem.name })
    .from(menuItem)
    .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId), eq(menuItem.id, input.menuItemId)));
  if (!dish) {
    throw field('menuItemId', 'not_found', 'There is no such menu item.', 'NOT_FOUND');
  }
  const items = input.lines.length === 0
    ? []
    : await tx
        .select({ id: stockItem.id, name: stockItem.name })
        .from(stockItem)
        .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId), inArray(stockItem.id, input.lines.map(line => line.itemId))));
  const names = new Map(items.map(item => [item.id, item.name]));
  input.lines.forEach((line, index) => {
    if (!names.has(line.itemId)) {
      throw field(`lines.${index}.itemId`, 'not_found', 'There is no such item at this property.', 'NOT_FOUND');
    }
  });
  const [existing] = await tx
    .select({ id: recipe.id, portions: recipe.portions })
    .from(recipe)
    .where(and(eq(recipe.orgId, ctx.orgId), eq(recipe.menuItemId, dish.id)))
    .for('update');
  if (input.lines.length === 0) {
    if (existing) {
      await tx.delete(recipe).where(eq(recipe.id, existing.id));
    }
  } else {
    const id = existing
      ? (await tx.update(recipe).set({ portions: input.portions, updatedBy: ctx.userId }).where(eq(recipe.id, existing.id)).returning({ id: recipe.id }))[0]!.id
      : (await tx.insert(recipe).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, menuItemId: dish.id, portions: input.portions, updatedBy: ctx.userId }).returning({ id: recipe.id }))[0]!.id;
    await tx.delete(recipeLine).where(eq(recipeLine.recipeId, id));
    await tx.insert(recipeLine).values(input.lines.map((line, sort) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, recipeId: id, itemId: line.itemId, quantityMilli: toMilli(line.quantity), sort })));
  }
  await audit({
    action: 'stores.recipe.save',
    entityType: 'menu_item',
    entityId: dish.id,
    before: existing ? { portions: existing.portions } : null,
    after: input.lines.length === 0 ? null : { portions: input.portions, lines: input.lines.map(line => ({ item: names.get(line.itemId)!, quantity: line.quantity })) },
  });
  return { menuItemId: dish.id, removed: input.lines.length === 0 };
}

/**
 * What one unit of each item costs today, in minor units per 1,000 thousandths: its average cost across the
 * stores, or its last cost in when no store holds it. Items never received are missing.
 */
export async function unitCosts(tx: DbExecutor, scope: Scope, itemIds?: string[]) {
  if (itemIds?.length === 0) {
    return new Map<string, { quantityMilli: bigint; valueMinor: bigint }>();
  }
  const filter = itemIds ? sql`and i.id in ${itemIds}` : sql``;
  const result = await tx.execute(sql`
    select i.id,
      coalesce((select sum(b.quantity_milli) from ${stockBalance} b where b.item_id = i.id), 0)::text as held,
      coalesce((select sum(b.value_minor) from ${stockBalance} b where b.item_id = i.id), 0)::text as value,
      last_in.quantity_milli::text as last_quantity, last_in.value_minor::text as last_value
    from ${stockItem} i
    left join lateral (
      select m.quantity_milli, m.value_minor from ${stockMovement} m
      where m.item_id = i.id and m.kind in ('receipt', 'opening') and m.quantity_milli > 0
      order by m.created_at desc limit 1
    ) last_in on true
    where i.org_id = ${scope.orgId} and i.property_id = ${scope.propertyId} ${filter}
  `);
  // A cost is kept as a fraction (value over quantity) so a recipe's lines are rounded once, at the end
  const costs = new Map<string, { quantityMilli: bigint; valueMinor: bigint }>();
  for (const row of rowsOf<{ id: string; held: string; value: string; last_quantity: string | null; last_value: string | null }>(result)) {
    if (BigInt(row.held) > 0n) {
      costs.set(row.id, { quantityMilli: BigInt(row.held), valueMinor: BigInt(row.value) });
    } else if (row.last_quantity !== null) {
      costs.set(row.id, { quantityMilli: BigInt(row.last_quantity), valueMinor: BigInt(row.last_value!) });
    }
  }
  return costs;
}

export type RecipeCost = {
  menuItemId: string;
  portions: number;
  /** One portion's cost in minor units; lines whose item has no cost yet count as nothing (`incomplete`). */
  costMinor: bigint;
  incomplete: boolean;
  lines: { itemId: string; quantityMilli: bigint; costMinor: bigint | null }[];
};

/** The property's recipes with what a portion of each costs today. */
export async function recipeCosts(tx: DbExecutor, scope: Scope): Promise<Map<string, RecipeCost>> {
  const rows = await tx
    .select({ menuItemId: recipe.menuItemId, portions: recipe.portions, itemId: recipeLine.itemId, quantityMilli: recipeLine.quantityMilli })
    .from(recipe)
    .innerJoin(recipeLine, eq(recipeLine.recipeId, recipe.id))
    .where(and(eq(recipe.orgId, scope.orgId), eq(recipe.propertyId, scope.propertyId)))
    .orderBy(recipe.menuItemId, recipeLine.sort);
  const costs = await unitCosts(tx, scope, [...new Set(rows.map(row => row.itemId))]);
  const out = new Map<string, RecipeCost>();
  for (const row of rows) {
    const entry = out.get(row.menuItemId) ?? { menuItemId: row.menuItemId, portions: row.portions, costMinor: 0n, incomplete: false, lines: [] };
    const cost = costs.get(row.itemId);
    entry.lines.push({ itemId: row.itemId, quantityMilli: row.quantityMilli, costMinor: cost ? divRoundHalfUp(row.quantityMilli * cost.valueMinor, cost.quantityMilli) : null });
    out.set(row.menuItemId, entry);
  }
  for (const entry of out.values()) {
    let batch = 0n;
    let known = 0n;
    for (const line of entry.lines) {
      const cost = costs.get(line.itemId);
      if (cost) {
        // Each line to a thousandth of a minor unit, so the portion is rounded once
        batch += divRoundHalfUp(line.quantityMilli * cost.valueMinor * 1000n, cost.quantityMilli);
        known += 1n;
      }
    }
    entry.incomplete = known < BigInt(entry.lines.length);
    entry.costMinor = divRoundHalfUp(batch, 1000n * BigInt(entry.portions));
  }
  return out;
}

/** A portion's cost as a share of the price before tax, in basis points. */
export const foodCostBps = (costMinor: bigint, priceMinor: bigint) => (priceMinor > 0n ? divRoundHalfUp(costMinor * 10000n, priceMinor) : null);

/**
 * The food cost report (FR-28.5) over a period, per stock item: expected use, the recipes times what was
 * sold (room-service items delivered, event plates served), against what was issued to the kitchen. Both
 * are valued at what the period's kitchen issues of the item cost on average (today's cost when none was
 * issued). Recipes are today's: a recipe changed in the period is applied to all of it.
 */
export async function foodCostBetween(tx: DbExecutor, scope: Scope, from: string, to: string) {
  const result = await tx.execute(sql`
    with sold as (
      select koi.menu_item_id, sum(koi.quantity)::bigint as portions
      from kitchen_order_item koi
      join kitchen_order ko on ko.id = koi.order_id
      where ko.org_id = ${scope.orgId} and ko.property_id = ${scope.propertyId} and ko.status = 'delivered' and ko.business_date between ${from} and ${to}
      group by koi.menu_item_id
      union all
      select em.menu_item_id, sum(em.served_plates)::bigint
      from event_meal em
      join event_day ed on ed.id = em.event_day_id
      where em.org_id = ${scope.orgId} and em.property_id = ${scope.propertyId} and em.status = 'served' and ed.date between ${from} and ${to}
      group by em.menu_item_id
    ),
    expected as (
      select rl.item_id, sum(s.portions * rl.quantity_milli * 1000 / r.portions) as milli_x1000
      from sold s
      join recipe r on r.menu_item_id = s.menu_item_id and r.org_id = ${scope.orgId}
      join recipe_line rl on rl.recipe_id = r.id
      group by rl.item_id
    ),
    issued as (
      select m.item_id, -sum(m.quantity_milli) as milli, -sum(m.value_minor) as value
      from stock_movement m
      where m.org_id = ${scope.orgId} and m.property_id = ${scope.propertyId} and m.kind in ('issue', 'issue_return') and m.department = 'kitchen' and m.business_date between ${from} and ${to}
      group by m.item_id
    )
    select i.id, i.name, i.unit::text as unit,
      coalesce(round(e.milli_x1000 / 1000.0), 0)::bigint::text as expected,
      coalesce(x.milli, 0)::text as issued, coalesce(x.value, 0)::text as issued_value
    from stock_item i
    left join expected e on e.item_id = i.id
    left join issued x on x.item_id = i.id
    where i.org_id = ${scope.orgId} and i.property_id = ${scope.propertyId} and (e.item_id is not null or x.item_id is not null)
    order by i.name
  `);
  const rows = rowsOf<{ id: string; name: string; unit: string; expected: string; issued: string; issued_value: string }>(result);
  const today = await unitCosts(tx, scope, rows.filter(row => BigInt(row.issued) === 0n).map(row => row.id));
  return rows.map((row) => {
    const expectedMilli = BigInt(row.expected);
    const issuedMilli = BigInt(row.issued);
    const issuedMinor = BigInt(row.issued_value);
    const cost = issuedMilli > 0n ? { quantityMilli: issuedMilli, valueMinor: issuedMinor } : today.get(row.id);
    const expectedMinor = cost ? divRoundHalfUp(expectedMilli * cost.valueMinor, cost.quantityMilli) : 0n;
    return { itemId: row.id, item: row.name, unit: row.unit, expectedMilli, expectedMinor, issuedMilli, issuedMinor, differenceMilli: issuedMilli - expectedMilli, differenceMinor: issuedMinor - expectedMinor };
  });
}

/** The night audit's food cost (FR-28.5): what was issued to the kitchen on the day, at cost. */
export async function kitchenIssuedOn(tx: DbExecutor, scope: Scope, date: string) {
  const [row] = await tx
    .select({ value: sql<string>`coalesce(-sum(${stockMovement.valueMinor}), 0)::text` })
    .from(stockMovement)
    .where(and(eq(stockMovement.orgId, scope.orgId), eq(stockMovement.propertyId, scope.propertyId), inArray(stockMovement.kind, ['issue', 'issue_return']), eq(stockMovement.department, 'kitchen'), eq(stockMovement.businessDate, date)));
  return BigInt(row?.value ?? '0');
}
