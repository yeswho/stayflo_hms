import type { DbExecutor } from '@/server/db';
import { sql } from 'drizzle-orm';
import 'server-only';

// The stores reports (Unit 15.4, FR-28.4), built from movements alone: each carries signed deltas, so what a
// store held on any date is the sum of its movements up to that date's end.

type Scope = { orgId: string; propertyId: string };

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** What each store held of each item at the end of a date, and its value (report `stock_on_hand`). */
export async function stockOnHand(tx: DbExecutor, scope: Scope, asOf: string) {
  const result = await tx.execute(sql`
    select s.name as store, i.name as item, i.unit::text as unit, sum(m.quantity_milli)::text as quantity, sum(m.value_minor)::text as value
    from stock_movement m
    join store s on s.id = m.store_id
    join stock_item i on i.id = m.item_id
    where m.org_id = ${scope.orgId} and m.property_id = ${scope.propertyId} and m.business_date <= ${asOf}
    group by s.name, i.name, i.unit
    having sum(m.quantity_milli) <> 0
    order by s.name, i.name
  `);
  return rowsOf<{ store: string; item: string; unit: string; quantity: string; value: string }>(result).map(r => ({ ...r, quantityMilli: BigInt(r.quantity), valueMinor: BigInt(r.value) }));
}

/** Every movement in a period, oldest first (report `stock_movements`); `limit` cuts a long list. */
export async function stockMovementsBetween(tx: DbExecutor, scope: Scope, from: string, to: string, limit: number | null) {
  const result = await tx.execute(sql`
    select m.business_date::text as date, s.name as store, i.name as item, i.unit::text as unit, m.kind::text as kind,
      m.department::text as department, m.quantity_milli::text as quantity, m.value_minor::text as value, m.reason
    from stock_movement m
    join store s on s.id = m.store_id
    join stock_item i on i.id = m.item_id
    where m.org_id = ${scope.orgId} and m.property_id = ${scope.propertyId} and m.business_date between ${from} and ${to}
    order by m.business_date, m.created_at, s.name, i.name, m.kind
    ${limit === null ? sql`` : sql`limit ${limit}`}
  `);
  return rowsOf<{ date: string; store: string; item: string; unit: string; kind: string; department: string | null; quantity: string; value: string; reason: string | null }>(result);
}

/** Stock issued over a period by department and item, at what it cost (report `consumption`). */
export async function consumptionBetween(tx: DbExecutor, scope: Scope, from: string, to: string) {
  const result = await tx.execute(sql`
    select m.department::text as department, i.name as item, i.unit::text as unit, (-sum(m.quantity_milli))::text as quantity, (-sum(m.value_minor))::text as value
    from stock_movement m
    join stock_item i on i.id = m.item_id
    where m.org_id = ${scope.orgId} and m.property_id = ${scope.propertyId} and m.kind in ('issue', 'issue_return') and m.business_date between ${from} and ${to}
    group by m.department, i.name, i.unit
    order by m.department, i.name
  `);
  return rowsOf<{ department: string; item: string; unit: string; quantity: string; value: string }>(result).map(r => ({ ...r, valueMinor: BigInt(r.value) }));
}
