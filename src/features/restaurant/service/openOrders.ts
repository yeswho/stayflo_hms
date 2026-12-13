import type { DbExecutor } from '@/server/tx';
import { and, asc, eq, notInArray } from 'drizzle-orm';
import { kitchenOrder } from '../schema';
import 'server-only';

// Kept apart from orders.ts, which reaches the guest session (next/headers, the app's database): the check-out
// guard and the worker load this feature's barrel, so it must stay free of app-only modules.

type Scope = { orgId: string; propertyId: string };

/**
 * Orders of a stay that are neither delivered nor cancelled, oldest first. Check-out is refused while any
 * exist (ARCHITECTURE §7.4), so nothing is left unbilled or still cooking when the guest leaves.
 */
export function openOrdersFor(tx: DbExecutor, scope: Scope, reservationId: string) {
  return tx
    .select({ id: kitchenOrder.id, kotNo: kitchenOrder.kotNo, businessDate: kitchenOrder.businessDate, status: kitchenOrder.status })
    .from(kitchenOrder)
    .where(and(
      eq(kitchenOrder.orgId, scope.orgId),
      eq(kitchenOrder.propertyId, scope.propertyId),
      eq(kitchenOrder.reservationId, reservationId),
      notInArray(kitchenOrder.status, ['delivered', 'cancelled']),
    ))
    .orderBy(asc(kitchenOrder.placedAt));
}
