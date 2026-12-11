import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { sql } from 'drizzle-orm';
import 'server-only';

// Rolling back a menu import (Unit 6.4, ARCHITECTURE §7.2, FR-15.5): blocked while any kitchen order holds
// one of the batch's items. Otherwise the items go, then the categories the batch created that no other
// item uses. The DELETE policies (migration 0074) let the app delete imported menu rows and no others.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** The batch's menu items that are on a kitchen order. Locks the batch's items. */
export async function importedMenuInUse(tx: DbExecutor, ctx: TenantContext, batchId: string) {
  const rows = rowsOf<{ id: string; label: string; ordered: boolean }>(await tx.execute(sql`
    select i.id, i.name as label,
      exists (select 1 from kitchen_order_item k where k.org_id = i.org_id and k.menu_item_id = i.id) as ordered
    from menu_item i
    where i.org_id = ${ctx.orgId} and i.property_id = ${ctx.propertyId}::uuid and i.import_batch_id = ${batchId}::uuid
    order by i.name
    for update of i`));
  return rows.filter(row => row.ordered).map(row => ({ kind: 'menu_item', id: row.id, label: row.label, reason: 'item_ordered' }));
}

export async function removeImportedMenu(ctx: TenantContext, tx: DbExecutor, batchId: string, audit: Audit) {
  const items = rowsOf<{ id: string }>(await tx.execute(sql`
    delete from menu_item where org_id = ${ctx.orgId} and property_id = ${ctx.propertyId}::uuid and import_batch_id = ${batchId}::uuid returning id`));
  const categories = rowsOf<{ id: string }>(await tx.execute(sql`
    delete from menu_category c
    where c.org_id = ${ctx.orgId} and c.property_id = ${ctx.propertyId}::uuid and c.import_batch_id = ${batchId}::uuid
      and not exists (select 1 from menu_item i where i.org_id = c.org_id and i.category_id = c.id)
    returning c.id`));
  await audit({ action: 'import.rollback.menu', entityType: 'import_batch', entityId: batchId, after: { items: items.length, categories: categories.length } });
  return { items: items.length, categories: categories.length };
}
