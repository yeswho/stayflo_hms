import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { kitchenOrder } from '../schema';
import 'server-only';

// The kitchen's moves on a ticket (FR-20.5, ARCHITECTURE §7.4, Unit 5.6): placed → preparing → ready, or
// cancelled with a reason from any state before delivery. Each move is one conditional UPDATE on the
// status it expects, so two cooks pressing at once can't both win: the second gets CONFLICT and refreshes.

type Audit = (entry: AuditEntry) => Promise<void>;
type Status = 'placed' | 'preparing' | 'ready' | 'delivered' | 'cancelled';

/** Why a move found nothing to update: no such ticket here, or it has already moved on. */
async function refuse(ctx: TenantContext, tx: DbExecutor, orderId: string): Promise<never> {
  const [row] = await tx
    .select({ status: kitchenOrder.status })
    .from(kitchenOrder)
    .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.propertyId, ctx.propertyId), eq(kitchenOrder.id, orderId)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This order no longer exists.');
  }
  throw new DomainError('CONFLICT', 'Someone else has already moved this order on.', { fieldErrors: { status: [row.status] } });
}

async function move(ctx: TenantContext, tx: DbExecutor, orderId: string, from: Status[], set: Parameters<ReturnType<DbExecutor['update']>['set']>[0]) {
  const [row] = await tx
    .update(kitchenOrder)
    .set(set)
    .where(and(
      eq(kitchenOrder.orgId, ctx.orgId),
      eq(kitchenOrder.propertyId, ctx.propertyId),
      eq(kitchenOrder.id, orderId),
      inArray(kitchenOrder.status, from),
    ))
    .returning({ id: kitchenOrder.id, kotNo: kitchenOrder.kotNo, businessDate: kitchenOrder.businessDate });
  return row ?? refuse(ctx, tx, orderId);
}

/** The kitchen starts cooking a placed ticket (`kot.prepare`). */
export async function startOrder(ctx: TenantContext, tx: DbExecutor, orderId: string, audit: Audit) {
  const row = await move(ctx, tx, orderId, ['placed'], { status: 'preparing', preparingAt: sql`now()` });
  await audit({ action: 'kitchen_order.started', entityType: 'kitchen_order', entityId: row.id, before: { status: 'placed' }, after: { status: 'preparing', kotNo: row.kotNo } });
  return { id: row.id, status: 'preparing' as const };
}

/** The dish is ready for the waiter (`kot.prepare`). */
export async function markReady(ctx: TenantContext, tx: DbExecutor, orderId: string, audit: Audit) {
  const row = await move(ctx, tx, orderId, ['preparing'], { status: 'ready', readyAt: sql`now()` });
  await audit({ action: 'kitchen_order.ready', entityType: 'kitchen_order', entityId: row.id, before: { status: 'preparing' }, after: { status: 'ready', kotNo: row.kotNo } });
  return { id: row.id, status: 'ready' as const };
}

/** Cancels a ticket not yet delivered (`kot.cancel`). Nothing was billed, so nothing is reversed. */
export async function cancelOrder(ctx: TenantContext, tx: DbExecutor, input: { orderId: string; reason: string }, audit: Audit) {
  const [before] = await tx
    .select({ status: kitchenOrder.status })
    .from(kitchenOrder)
    .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.propertyId, ctx.propertyId), eq(kitchenOrder.id, input.orderId)));
  const row = await move(ctx, tx, input.orderId, ['placed', 'preparing', 'ready'], { status: 'cancelled', cancelledAt: sql`now()`, cancelledBy: ctx.userId, cancelReason: input.reason });
  await audit({ action: 'kitchen_order.cancelled', entityType: 'kitchen_order', entityId: row.id, before: { status: before?.status }, after: { status: 'cancelled', kotNo: row.kotNo }, reason: input.reason });
  return { id: row.id, status: 'cancelled' as const };
}
