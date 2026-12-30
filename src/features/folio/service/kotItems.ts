import type { DbExecutor } from '@/server/tx';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { kitchenOrder, kitchenOrderItem } from '@/models/Schema';
import { folioPosting } from '../schema';
import 'server-only';

// The menu items behind a room-service charge line (`KOT n · <charge code>`). One source for the folio panel
// and the printed invoice, so both always show the same items for the same line. No schema of its own: it
// reads the order's item snapshots through `kitchen_order_item.posting_id`, which delivery sets once.

type Scope = { orgId: string; propertyId: string };

/** One ordered item, net of tax (a KOT's items add up to its charge lines); minor units as strings. */
export type KotItem = { id: string; kotNo: number; businessDate: string; name: string; quantity: number; unitPriceMinor: string; amountMinor: string };

/**
 * The items behind each of the given postings, by posting id; postings with none are absent. A charge moved
 * to another window (Unit 4.3) is a copy whose `source_ref` names the line it moved, so the copy is traced
 * back, through any further moves, to the posting delivery billed.
 */
export async function kotItemsFor(tx: DbExecutor, scope: Scope, postingIds: string[]): Promise<Map<string, KotItem[]>> {
  const origin = new Map(postingIds.map(id => [id, id]));
  let pending = [...new Set(postingIds)];
  // A move can be moved again, so follow the chain; each step is one more transfer of the same line
  for (let step = 0; pending.length > 0 && step < 20; step++) {
    const rows = await tx
      .select({ id: folioPosting.id, source: folioPosting.source, sourceRef: folioPosting.sourceRef, movesPostingId: folioPosting.movesPostingId, parentPostingId: folioPosting.parentPostingId })
      .from(folioPosting)
      .where(and(eq(folioPosting.orgId, scope.orgId), eq(folioPosting.propertyId, scope.propertyId), inArray(folioPosting.id, pending)));
    const next = new Map<string, string>();
    for (const row of rows) {
      if (row.source === 'transfer' && row.sourceRef && !row.movesPostingId && !row.parentPostingId) {
        next.set(row.id, row.sourceRef);
      }
    }
    for (const [id, at] of origin) {
      const up = next.get(at);
      if (up) {
        origin.set(id, up);
      }
    }
    pending = [...new Set(next.values())];
  }
  const roots = [...new Set(origin.values())];
  if (roots.length === 0) {
    return new Map();
  }
  const rows = await tx
    .select({
      postingId: kitchenOrderItem.postingId,
      id: kitchenOrderItem.id,
      kotNo: kitchenOrder.kotNo,
      businessDate: kitchenOrder.businessDate,
      name: kitchenOrderItem.name,
      quantity: kitchenOrderItem.quantity,
      unitPriceMinor: kitchenOrderItem.unitPriceMinor,
    })
    .from(kitchenOrderItem)
    .innerJoin(kitchenOrder, and(eq(kitchenOrder.orgId, kitchenOrderItem.orgId), eq(kitchenOrder.propertyId, kitchenOrderItem.propertyId), eq(kitchenOrder.id, kitchenOrderItem.orderId)))
    .where(and(eq(kitchenOrderItem.orgId, scope.orgId), eq(kitchenOrderItem.propertyId, scope.propertyId), inArray(kitchenOrderItem.postingId, roots)))
    .orderBy(asc(kitchenOrderItem.name), asc(kitchenOrderItem.id));
  const byRoot = new Map<string, KotItem[]>();
  for (const row of rows) {
    const item = { id: row.id, kotNo: row.kotNo, businessDate: row.businessDate, name: row.name, quantity: row.quantity, unitPriceMinor: row.unitPriceMinor.toString(), amountMinor: (row.unitPriceMinor * BigInt(row.quantity)).toString() };
    byRoot.set(row.postingId!, [...(byRoot.get(row.postingId!) ?? []), item]);
  }
  const result = new Map<string, KotItem[]>();
  for (const [id, root] of origin) {
    const items = byRoot.get(root);
    if (items) {
      result.set(id, items);
    }
  }
  return result;
}
