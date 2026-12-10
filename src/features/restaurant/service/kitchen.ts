import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { postRestaurantCharges } from '@/features/folio';
import { DomainError } from '@/server/errors';
import { toDecimalString } from '@/utils/money';
import { kitchenOrder, kitchenOrderItem } from '../schema';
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

/**
 * The waiter hands the order over (`kot.deliver`, FR-20.6, FR-20.7), and it is billed in the same
 * transaction: lock the order, require `ready`, post one charge per charge code to the stay's folio
 * (`postRestaurantCharges`: window 1, routing, taxes), tie each line to its posting, mark it delivered.
 * A second delivery waits on the lock, then finds it delivered: CONFLICT, and nothing is posted twice.
 * While night audit runs the posting is refused (SF002 → CONFLICT) and everything rolls back.
 */
export async function deliverOrder(ctx: TenantContext, tx: DbExecutor, orderId: string, audit: Audit) {
  const [order] = await tx
    .select({ id: kitchenOrder.id, status: kitchenOrder.status, kotNo: kitchenOrder.kotNo, reservationId: kitchenOrder.reservationId })
    .from(kitchenOrder)
    .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.propertyId, ctx.propertyId), eq(kitchenOrder.id, orderId)))
    .for('update');
  if (!order) {
    throw new DomainError('NOT_FOUND', 'This order no longer exists.');
  }
  if (order.status !== 'ready') {
    throw new DomainError('CONFLICT', order.status === 'delivered' ? 'This order has already been delivered.' : 'This order isn\'t ready yet.', { fieldErrors: { status: [order.status] } });
  }
  const lines = await tx
    .select({ chargeCodeId: kitchenOrderItem.chargeCodeId, unitPriceMinor: kitchenOrderItem.unitPriceMinor, quantity: kitchenOrderItem.quantity })
    .from(kitchenOrderItem)
    .where(and(eq(kitchenOrderItem.orgId, ctx.orgId), eq(kitchenOrderItem.orderId, order.id)));
  const byCode = new Map<string, bigint>();
  for (const line of lines) {
    byCode.set(line.chargeCodeId, (byCode.get(line.chargeCodeId) ?? 0n) + line.unitPriceMinor * BigInt(line.quantity));
  }
  const postings = await postRestaurantCharges(tx, ctx, {
    orderId: order.id,
    kotNo: order.kotNo,
    reservationId: order.reservationId,
    charges: [...byCode].map(([chargeCodeId, amountMinor]) => ({ chargeCodeId, amountMinor })),
  });
  for (const posting of postings) {
    await tx
      .update(kitchenOrderItem)
      .set({ postingId: posting.postingId })
      .where(and(eq(kitchenOrderItem.orgId, ctx.orgId), eq(kitchenOrderItem.orderId, order.id), eq(kitchenOrderItem.chargeCodeId, posting.chargeCodeId), isNull(kitchenOrderItem.postingId)));
  }
  await tx
    .update(kitchenOrder)
    .set({ status: 'delivered', deliveredAt: sql`now()`, deliveredBy: ctx.userId })
    .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.id, order.id)));
  const total = postings.reduce((sum, posting) => sum + posting.totalMinor, 0n);
  await audit({
    action: 'kitchen_order.delivered',
    entityType: 'kitchen_order',
    entityId: order.id,
    before: { status: 'ready' },
    after: {
      status: 'delivered',
      kotNo: order.kotNo,
      reservationId: order.reservationId,
      postings: postings.map(posting => ({ postingId: posting.postingId, folioId: posting.folioId, windowNo: posting.windowNo, total: toDecimalString(posting.totalMinor, ctx.currency) })),
      total: toDecimalString(total, ctx.currency),
    },
  });
  return { id: order.id, status: 'delivered' as const, totalMinor: total.toString() };
}
