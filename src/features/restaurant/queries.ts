import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { chargeTaxesIn } from '@/features/accounting';
import { chargeCode, property, room, roomType } from '@/models/Schema';
import { withAnonymous, withTenant } from '@/server/db';
import { kitchenOrder, kitchenOrderItem, menuCategory, menuItem, roomQr } from './schema';
import { hasGuestSession, resolveGuestStay } from './service/guest';
import { resolveRoomQr } from './service/qr';
import { orderingStay } from './service/stay';
import 'server-only';

// Menu settings reads (Unit 5.2). Prices go to the page as minor units in strings: bigint doesn't cross
// the server/client boundary, and the page formats them.

export type MenuCategoryView = { id: string; name: string; nameNe: string | null; kind: 'room_service' | 'catering'; sort: number; isActive: boolean };
export type MenuItemView = {
  id: string;
  categoryId: string;
  code: string | null;
  name: string;
  nameNe: string | null;
  description: string;
  descriptionNe: string | null;
  chargeCodeId: string;
  priceMinor: string;
  avgPrepMinutes: number;
  isVeg: boolean;
  isAvailable: boolean;
  isActive: boolean;
  sort: number;
};
/** Food and beverage charge codes a menu item can bill under (inactive ones only label existing items). */
export type MenuChargeCodeView = { id: string; code: string; name: string; isActive: boolean };
export type MenuSetup = { categories: MenuCategoryView[]; items: MenuItemView[]; chargeCodes: MenuChargeCodeView[] };

export function getMenuSetup(ctx: TenantContext): Promise<MenuSetup> {
  return withTenant(ctx, async (tx) => {
    const categories = await tx
      .select({ id: menuCategory.id, name: menuCategory.name, nameNe: menuCategory.nameNe, kind: menuCategory.kind, sort: menuCategory.sort, isActive: menuCategory.isActive })
      .from(menuCategory)
      .where(and(eq(menuCategory.orgId, ctx.orgId), eq(menuCategory.propertyId, ctx.propertyId)))
      .orderBy(asc(menuCategory.sort), asc(menuCategory.name));
    const items = await tx
      .select({
        id: menuItem.id,
        categoryId: menuItem.categoryId,
        code: menuItem.code,
        name: menuItem.name,
        nameNe: menuItem.nameNe,
        description: menuItem.description,
        descriptionNe: menuItem.descriptionNe,
        chargeCodeId: menuItem.chargeCodeId,
        priceMinor: menuItem.priceMinor,
        avgPrepMinutes: menuItem.avgPrepMinutes,
        isVeg: menuItem.isVeg,
        isAvailable: menuItem.isAvailable,
        isActive: menuItem.isActive,
        sort: menuItem.sort,
      })
      .from(menuItem)
      .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId)))
      .orderBy(asc(menuItem.sort), asc(menuItem.name));
    const chargeCodes = await tx
      .select({ id: chargeCode.id, code: chargeCode.code, name: chargeCode.name, isActive: chargeCode.isActive })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.category, 'fnb')))
      .orderBy(asc(chargeCode.code));
    return { categories, items: items.map(item => ({ ...item, priceMinor: String(item.priceMinor) })), chargeCodes };
  });
}

/** One room's code on the printable sheet (Unit 5.3). The token is what the QR encodes, after `/r/`. */
export type RoomQrView = { roomId: string; number: string; floor: string | null; roomTypeName: string; token: string; rotatedAt: string | null };

/** Every active room with its current code, in room-number order (101, 102, …, 1001). */
export function getRoomQrSheet(ctx: TenantContext): Promise<RoomQrView[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ roomId: room.id, number: room.number, floor: room.floor, roomTypeName: roomType.name, token: roomQr.token, rotatedAt: roomQr.rotatedAt })
      .from(room)
      .innerJoin(roomQr, and(eq(roomQr.orgId, room.orgId), eq(roomQr.roomId, room.id)))
      .innerJoin(roomType, and(eq(roomType.orgId, room.orgId), eq(roomType.id, room.roomTypeId)))
      .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)));
    return rows
      .map(row => ({ ...row, rotatedAt: row.rotatedAt?.toISOString() ?? null }))
      .sort((a, b) => a.number.localeCompare(b.number, 'en', { numeric: true }));
  });
}

/** A tax a charge code adds to (or includes in) its prices, as the guest menu states it. */
export type GuestTaxView = { name: string; rateBps: number | null; inclusive: boolean; order: number };
type OrderMenuItemView = {
  id: string;
  categoryId: string;
  name: string;
  nameNe: string | null;
  description: string;
  descriptionNe: string | null;
  chargeCodeId: string;
  priceMinor: string;
  avgPrepMinutes: number;
  isVeg: boolean;
};
export type GuestMenu = {
  propertyName: string;
  roomNumber: string;
  currency: string;
  categories: { id: string; name: string; nameNe: string | null }[];
  items: OrderMenuItemView[];
  /** By charge code: the taxes valid on the business date. Slab rules are listed whatever the price. */
  taxes: Record<string, GuestTaxView[]>;
};

type Scope = { orgId: string; propertyId: string };

/** What can be ordered now: active, available items in active room-service categories, and categories that have some. */
async function orderableMenu(tx: DbExecutor, scope: Scope) {
  const categories = await tx
    .select({ id: menuCategory.id, name: menuCategory.name, nameNe: menuCategory.nameNe })
    .from(menuCategory)
    .where(and(eq(menuCategory.orgId, scope.orgId), eq(menuCategory.propertyId, scope.propertyId), eq(menuCategory.isActive, true), eq(menuCategory.kind, 'room_service')))
    .orderBy(asc(menuCategory.sort), asc(menuCategory.name));
  const items = categories.length === 0
    ? []
    : await tx
        .select({
          id: menuItem.id,
          categoryId: menuItem.categoryId,
          name: menuItem.name,
          nameNe: menuItem.nameNe,
          description: menuItem.description,
          descriptionNe: menuItem.descriptionNe,
          chargeCodeId: menuItem.chargeCodeId,
          priceMinor: menuItem.priceMinor,
          avgPrepMinutes: menuItem.avgPrepMinutes,
          isVeg: menuItem.isVeg,
        })
        .from(menuItem)
        .where(and(
          eq(menuItem.orgId, scope.orgId),
          eq(menuItem.propertyId, scope.propertyId),
          eq(menuItem.isActive, true),
          eq(menuItem.isAvailable, true),
          inArray(menuItem.categoryId, categories.map(c => c.id)),
        ))
        .orderBy(asc(menuItem.sort), asc(menuItem.name));
  return {
    categories: categories.filter(c => items.some(item => item.categoryId === c.id)),
    items: items.map(item => ({ ...item, priceMinor: String(item.priceMinor) })),
  };
}

/**
 * The menu behind a scanned room code (FR-20.3), or null. Null covers every reason ordering isn't
 * available, and the page shows them all the same way so a code reveals nothing about the stay: an
 * unknown or rotated token, an inactive room or property, or no stay that may order (`orderingStay`).
 */
export async function getGuestMenu(token: string): Promise<GuestMenu | null> {
  const ref = await withAnonymous(tx => resolveRoomQr(tx, token));
  if (!ref) {
    return null;
  }
  return withTenant({ orgId: ref.orgId }, async (tx) => {
    const [place] = await tx
      .select({ name: property.name, currency: property.currency, businessDate: property.currentBusinessDate })
      .from(property)
      .where(and(eq(property.orgId, ref.orgId), eq(property.id, ref.propertyId)));
    const stay = place && await orderingStay(tx, ref, place.businessDate, { roomId: ref.roomId });
    if (!place || !stay) {
      return null;
    }
    const today = place.businessDate;
    const menu = await orderableMenu(tx, ref);
    const taxes: Record<string, GuestTaxView[]> = {};
    for (const id of new Set(menu.items.map(item => item.chargeCodeId))) {
      const seen = new Set<string>();
      taxes[id] = (await chargeTaxesIn(tx, ref, { id }))
        .filter(tax => (tax.validFrom === null || tax.validFrom <= today) && (tax.validTo === null || today < tax.validTo))
        .sort((a, b) => a.compoundOrder - b.compoundOrder || a.code.localeCompare(b.code))
        .filter(tax => !seen.has(tax.taxCodeId) && seen.add(tax.taxCodeId))
        .map(tax => ({ name: tax.name, rateBps: tax.kind === 'percent' ? tax.rateBps : null, inclusive: tax.inclusive, order: tax.compoundOrder }));
    }
    return { propertyName: place.name, roomNumber: stay.roomNumber, currency: place.currency, ...menu, taxes };
  });
}

/** The menu staff take room-service orders from (Unit 5.4): the same dishes a guest can order. */
export type OrderMenu = { categories: { id: string; name: string; nameNe: string | null }[]; items: OrderMenuItemView[] };

export function getOrderMenu(ctx: TenantContext): Promise<OrderMenu> {
  return withTenant(ctx, tx => orderableMenu(tx, ctx));
}

/** A stay's room-service order as the reservation page lists it. */
export type StayOrderView = {
  id: string;
  kotNo: number;
  businessDate: string;
  status: 'placed' | 'preparing' | 'ready' | 'delivered' | 'cancelled';
  source: 'guest_qr' | 'staff';
  placedAt: string;
  note: string;
  cancelReason: string | null;
  items: { name: string; quantity: number; unitPriceMinor: string; note: string }[];
  totalMinor: string;
};

/** Every room-service order of a reservation, newest first, with its lines (snapshots, not today's menu). */
export function getStayOrders(ctx: TenantContext, reservationId: string): Promise<StayOrderView[]> {
  return withTenant(ctx, tx => ordersOfStay(tx, ctx, reservationId));
}

async function ordersOfStay(tx: DbExecutor, ctx: Scope, reservationId: string): Promise<StayOrderView[]> {
  const orders = await tx
    .select({
      id: kitchenOrder.id,
      kotNo: kitchenOrder.kotNo,
      businessDate: kitchenOrder.businessDate,
      status: kitchenOrder.status,
      source: kitchenOrder.source,
      placedAt: kitchenOrder.placedAt,
      note: kitchenOrder.note,
      cancelReason: kitchenOrder.cancelReason,
    })
    .from(kitchenOrder)
    .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.propertyId, ctx.propertyId), eq(kitchenOrder.reservationId, reservationId)))
    .orderBy(desc(kitchenOrder.placedAt), desc(kitchenOrder.kotNo));
  const lines = orders.length === 0
    ? []
    : await tx
        .select({ orderId: kitchenOrderItem.orderId, name: kitchenOrderItem.name, quantity: kitchenOrderItem.quantity, unitPriceMinor: kitchenOrderItem.unitPriceMinor, note: kitchenOrderItem.note })
        .from(kitchenOrderItem)
        .where(and(eq(kitchenOrderItem.orgId, ctx.orgId), inArray(kitchenOrderItem.orderId, orders.map(o => o.id))))
        .orderBy(asc(kitchenOrderItem.name));
  return orders.map((order) => {
    const own = lines.filter(line => line.orderId === order.id);
    return {
      ...order,
      placedAt: order.placedAt.toISOString(),
      items: own.map(line => ({ name: line.name, quantity: line.quantity, unitPriceMinor: String(line.unitPriceMinor), note: line.note })),
      totalMinor: String(own.reduce((sum, line) => sum + line.unitPriceMinor * BigInt(line.quantity), 0n)),
    };
  });
}

/**
 * The guest's side of the room page (Unit 5.5): whether this browser has verified the stay, and if so the
 * stay's orders. Null when the code can't order (the page then shows the unavailable notice). Staff cancel
 * reasons stay internal: a guest sees only that an order was cancelled.
 */
export async function getGuestSession(token: string): Promise<{ verified: boolean; orders: StayOrderView[] } | null> {
  const stay = await resolveGuestStay(token);
  if (!stay) {
    return null;
  }
  if (!await hasGuestSession(token, stay)) {
    return { verified: false, orders: [] };
  }
  const orders = await withTenant(stay, tx => ordersOfStay(tx, stay, stay.reservationId));
  return { verified: true, orders: orders.map(order => ({ ...order, cancelReason: null })) };
}

/** An open ticket as the kitchen display shows it (Unit 5.6). */
export type KitchenTicket = {
  id: string;
  kotNo: number;
  businessDate: string;
  status: 'placed' | 'preparing' | 'ready';
  source: 'guest_qr' | 'staff';
  roomNumber: string;
  guestName: string;
  note: string;
  placedAt: string;
  readyAt: string | null;
  /** The order's estimate: its slowest dish's current prep time, in minutes. */
  estimateMinutes: number;
  items: { name: string; quantity: number; note: string }[];
};

/**
 * Every ticket the kitchen still has to cook or hand over, oldest first, whatever its business date (a
 * ticket from before night audit stays until it is delivered or cancelled). `now` is the database clock,
 * so elapsed times don't depend on the tablet's clock.
 */
export function getKitchenBoard(ctx: TenantContext): Promise<{ now: string; tickets: KitchenTicket[] }> {
  return withTenant(ctx, async (tx) => {
    const orders = await tx
      .select({
        id: kitchenOrder.id,
        kotNo: kitchenOrder.kotNo,
        businessDate: kitchenOrder.businessDate,
        status: kitchenOrder.status,
        source: kitchenOrder.source,
        roomNumber: room.number,
        guestName: kitchenOrder.guestName,
        note: kitchenOrder.note,
        placedAt: kitchenOrder.placedAt,
        readyAt: kitchenOrder.readyAt,
      })
      .from(kitchenOrder)
      .innerJoin(room, and(eq(room.orgId, kitchenOrder.orgId), eq(room.id, kitchenOrder.roomId)))
      .where(and(eq(kitchenOrder.orgId, ctx.orgId), eq(kitchenOrder.propertyId, ctx.propertyId), inArray(kitchenOrder.status, ['placed', 'preparing', 'ready'])))
      .orderBy(asc(kitchenOrder.placedAt), asc(kitchenOrder.kotNo));
    const lines = orders.length === 0
      ? []
      : await tx
          .select({ orderId: kitchenOrderItem.orderId, name: kitchenOrderItem.name, quantity: kitchenOrderItem.quantity, note: kitchenOrderItem.note, prep: menuItem.avgPrepMinutes })
          .from(kitchenOrderItem)
          .innerJoin(menuItem, and(eq(menuItem.orgId, kitchenOrderItem.orgId), eq(menuItem.id, kitchenOrderItem.menuItemId)))
          .where(and(eq(kitchenOrderItem.orgId, ctx.orgId), inArray(kitchenOrderItem.orderId, orders.map(o => o.id))))
          .orderBy(asc(kitchenOrderItem.name), asc(kitchenOrderItem.id));
    const [clock] = await tx.execute(sql`select now() as now`).then(result => (result as unknown as { rows: { now: Date | string }[] }).rows);
    return {
      now: new Date(clock!.now).toISOString(),
      tickets: orders.map((order) => {
        const own = lines.filter(line => line.orderId === order.id);
        return {
          ...order,
          status: order.status as KitchenTicket['status'],
          placedAt: order.placedAt.toISOString(),
          readyAt: order.readyAt?.toISOString() ?? null,
          estimateMinutes: Math.max(0, ...own.map(line => line.prep)),
          items: own.map(line => ({ name: line.name, quantity: line.quantity, note: line.note })),
        };
      }),
    };
  });
}
