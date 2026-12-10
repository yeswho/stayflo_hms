import type { PlaceKitchenOrderData } from '../model';
import type { OrderingStay } from './stay';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { GuestContext } from '@/server/guest-action';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { toDecimalString } from '@/utils/money';
import { kitchenOrder, kitchenOrderItem, kotSequence, menuCategory, menuItem } from '../schema';
import { recordGuestOrder } from './guest';
import { orderingStay } from './stay';
import 'server-only';

// Placing room-service orders (FR-20.5, FR-20.7, ARCHITECTURE §7.4, Unit 5.4). One transaction checks the
// stay, takes the day's next KOT number under the sequence row's lock, and snapshots each item. Nothing is
// billed here: delivery posts to the folio (Unit 5.7), so a day in night audit doesn't block ordering.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/** The day's next KOT number: an upsert that creates the counter at 2 (handing out 1) or increments it. */
async function nextKotNo(tx: DbExecutor, scope: Scope, businessDate: string): Promise<number> {
  const [row] = await tx
    .insert(kotSequence)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, businessDate, nextNo: 2 })
    .onConflictDoUpdate({ target: [kotSequence.propertyId, kotSequence.businessDate], set: { nextNo: sql`${kotSequence.nextNo} + 1` } })
    .returning({ nextNo: kotSequence.nextNo });
  return row!.nextNo - 1;
}

/**
 * Inserts an order for a stay that may order (`orderingStay`). Every item must be active, available and in
 * an active category, or nothing is placed and `unavailable` lists the item ids. Shared by staff orders
 * and guest QR orders (Unit 5.5), which differ only in `source` and `placedBy`.
 */
export async function placeOrder(
  tx: DbExecutor,
  scope: Scope & { businessDate: string },
  stay: OrderingStay,
  order: Pick<PlaceKitchenOrderData, 'items' | 'note'> & { source: 'staff' | 'guest_qr'; placedBy: string },
) {
  const ids = [...new Set(order.items.map(line => line.menuItemId))];
  const menu = await tx
    .select({ id: menuItem.id, name: menuItem.name, chargeCodeId: menuItem.chargeCodeId, priceMinor: menuItem.priceMinor, currency: menuItem.currency })
    .from(menuItem)
    .innerJoin(menuCategory, and(eq(menuCategory.orgId, menuItem.orgId), eq(menuCategory.id, menuItem.categoryId)))
    .where(and(
      eq(menuItem.orgId, scope.orgId),
      eq(menuItem.propertyId, scope.propertyId),
      inArray(menuItem.id, ids),
      eq(menuItem.isActive, true),
      eq(menuItem.isAvailable, true),
      eq(menuCategory.isActive, true),
    ));
  const byId = new Map(menu.map(item => [item.id, item]));
  const unavailable = ids.filter(id => !byId.has(id));
  if (unavailable.length > 0) {
    throw new DomainError('CONFLICT', 'Some dishes are no longer available. Remove them and send the order again.', { fieldErrors: { items: ['unavailable'], unavailable } });
  }

  const kotNo = await nextKotNo(tx, scope, scope.businessDate);
  const [created] = await tx
    .insert(kitchenOrder)
    .values({
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      businessDate: scope.businessDate,
      kotNo,
      roomId: stay.roomId,
      reservationId: stay.reservationId,
      source: order.source,
      guestName: stay.guestName,
      note: order.note,
      placedBy: order.placedBy,
    })
    .returning({ id: kitchenOrder.id });
  const lines = order.items.map((line) => {
    const item = byId.get(line.menuItemId)!;
    return {
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      orderId: created!.id,
      menuItemId: item.id,
      name: item.name,
      chargeCodeId: item.chargeCodeId,
      unitPriceMinor: item.priceMinor,
      currency: item.currency,
      quantity: line.quantity,
      note: line.note,
    };
  });
  await tx.insert(kitchenOrderItem).values(lines);
  const totalMinor = lines.reduce((sum, line) => sum + line.unitPriceMinor * BigInt(line.quantity), 0n);
  return { id: created!.id, kotNo, lines, totalMinor };
}

/** A room-service order taken by staff for an in-house guest (`kot.order`). */
export async function placeStaffOrder(ctx: TenantContext, tx: DbExecutor, input: PlaceKitchenOrderData, audit: Audit) {
  const stay = await orderingStay(tx, ctx, ctx.businessDate, { reservationId: input.reservationId });
  if (!stay) {
    throw new DomainError('CONFLICT', 'Room service is only for guests checked in today.', { fieldErrors: { reservationId: ['not_in_house'] } });
  }
  const placed = await placeOrder(tx, ctx, stay, { items: input.items, note: input.note, source: 'staff', placedBy: ctx.userId });
  const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
  await audit({
    action: 'kitchen_order.placed',
    entityType: 'kitchen_order',
    entityId: placed.id,
    after: {
      kotNo: placed.kotNo,
      businessDate: ctx.businessDate,
      reservationId: stay.reservationId,
      room: stay.roomNumber,
      items: placed.lines.map(line => ({ name: line.name, quantity: line.quantity, unitPrice: money(line.unitPriceMinor), note: line.note || undefined })),
      total: money(placed.totalMinor),
    },
  });
  return { id: placed.id, kotNo: placed.kotNo };
}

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

/** A guest's own order from the room QR page (Unit 5.5): the stay comes from the verified session. */
export async function placeGuestOrder(ctx: GuestContext, tx: DbExecutor, input: Pick<PlaceKitchenOrderData, 'items' | 'note'>, audit: Audit) {
  const stay = await orderingStay(tx, ctx, ctx.businessDate, { reservationId: ctx.reservationId });
  if (!stay || stay.roomId !== ctx.roomId) {
    throw new DomainError('NOT_FOUND', 'Ordering isn\'t available for this room.', { fieldErrors: { token: ['unavailable'] } });
  }
  const placed = await placeOrder(tx, ctx, stay, { items: input.items, note: input.note, source: 'guest_qr', placedBy: ctx.userId });
  await recordGuestOrder(tx, ctx);
  const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
  await audit({
    action: 'kitchen_order.placed',
    entityType: 'kitchen_order',
    entityId: placed.id,
    after: {
      kotNo: placed.kotNo,
      businessDate: ctx.businessDate,
      reservationId: stay.reservationId,
      room: stay.roomNumber,
      items: placed.lines.map(line => ({ name: line.name, quantity: line.quantity, unitPrice: money(line.unitPriceMinor), note: line.note || undefined })),
      total: money(placed.totalMinor),
    },
  });
  return { id: placed.id, kotNo: placed.kotNo };
}

/** A guest cancels their own order, only while it is still `placed` (the kitchen hasn't started it). */
export async function cancelGuestOrder(ctx: GuestContext, tx: DbExecutor, orderId: string, audit: Audit) {
  const [row] = await tx
    .update(kitchenOrder)
    .set({ status: 'cancelled', cancelledAt: sql`now()`, cancelledBy: ctx.userId, cancelReason: 'Cancelled by the guest' })
    .where(and(
      eq(kitchenOrder.orgId, ctx.orgId),
      eq(kitchenOrder.propertyId, ctx.propertyId),
      eq(kitchenOrder.id, orderId),
      eq(kitchenOrder.reservationId, ctx.reservationId),
      eq(kitchenOrder.status, 'placed'),
    ))
    .returning({ id: kitchenOrder.id, kotNo: kitchenOrder.kotNo });
  if (!row) {
    throw new DomainError('CONFLICT', 'The kitchen has already started this order.', { fieldErrors: { orderId: ['not_placed'] } });
  }
  await audit({ action: 'kitchen_order.cancelled', entityType: 'kitchen_order', entityId: row.id, before: { status: 'placed' }, after: { status: 'cancelled', kotNo: row.kotNo, reason: 'guest' } });
  return { id: row.id };
}
