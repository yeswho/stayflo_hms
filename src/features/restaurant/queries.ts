import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { chargeTaxesIn } from '@/features/accounting';
import { chargeCode, property, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { withAnonymous, withTenant } from '@/server/db';
import { menuCategory, menuItem, roomQr } from './schema';
import { resolveRoomQr } from './service/qr';
import 'server-only';

// Menu settings reads (Unit 5.2). Prices go to the page as minor units in strings: bigint doesn't cross
// the server/client boundary, and the page formats them.

export type MenuCategoryView = { id: string; name: string; nameNe: string | null; sort: number; isActive: boolean };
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
      .select({ id: menuCategory.id, name: menuCategory.name, nameNe: menuCategory.nameNe, sort: menuCategory.sort, isActive: menuCategory.isActive })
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
export type GuestTaxView = { name: string; rateBps: number | null; inclusive: boolean };
type GuestMenuItemView = {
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
  items: GuestMenuItemView[];
  /** By charge code: the taxes valid on the business date. Slab rules are listed whatever the price. */
  taxes: Record<string, GuestTaxView[]>;
};

/**
 * The menu behind a scanned room code (FR-20.3), or null. Null covers every reason ordering isn't
 * available, and the page shows them all the same way so a code reveals nothing about the stay: an
 * unknown or rotated token, an inactive room or property, or no `checked_in` stay in the room on the
 * property's business date (a guest leaving today still counts until checked out). Only active,
 * available items in active categories are listed.
 */
export async function getGuestMenu(token: string): Promise<GuestMenu | null> {
  const ref = await withAnonymous(tx => resolveRoomQr(tx, token));
  if (!ref) {
    return null;
  }
  return withTenant({ orgId: ref.orgId }, async (tx) => {
    const [place] = await tx
      .select({ name: property.name, currency: property.currency, businessDate: property.currentBusinessDate, roomNumber: room.number })
      .from(property)
      .innerJoin(room, and(eq(room.orgId, property.orgId), eq(room.propertyId, property.id)))
      .where(and(eq(property.orgId, ref.orgId), eq(property.id, ref.propertyId), eq(room.id, ref.roomId)));
    if (!place) {
      return null;
    }
    const today = place.businessDate;
    const [stay] = await tx
      .select({ id: reservation.id })
      .from(roomAssignment)
      .innerJoin(reservation, and(eq(reservation.orgId, roomAssignment.orgId), eq(reservation.id, roomAssignment.reservationId)))
      .where(and(
        eq(roomAssignment.orgId, ref.orgId),
        eq(roomAssignment.propertyId, ref.propertyId),
        eq(roomAssignment.roomId, ref.roomId),
        isNull(roomAssignment.releasedAt),
        eq(reservation.status, 'checked_in'),
        lte(roomAssignment.startDate, today),
        // The nights held, or departure day itself while the guest is still checked in
        or(gt(roomAssignment.endDate, today), and(eq(roomAssignment.endDate, today), eq(reservation.departure, today))),
      ))
      .limit(1);
    if (!stay) {
      return null;
    }

    const scope = and(eq(menuCategory.orgId, ref.orgId), eq(menuCategory.propertyId, ref.propertyId), eq(menuCategory.isActive, true));
    const categories = await tx
      .select({ id: menuCategory.id, name: menuCategory.name, nameNe: menuCategory.nameNe })
      .from(menuCategory)
      .where(scope)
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
            eq(menuItem.orgId, ref.orgId),
            eq(menuItem.propertyId, ref.propertyId),
            eq(menuItem.isActive, true),
            eq(menuItem.isAvailable, true),
            inArray(menuItem.categoryId, categories.map(c => c.id)),
          ))
          .orderBy(asc(menuItem.sort), asc(menuItem.name));

    const taxes: Record<string, GuestTaxView[]> = {};
    for (const id of new Set(items.map(item => item.chargeCodeId))) {
      const seen = new Set<string>();
      taxes[id] = (await chargeTaxesIn(tx, ref, { id }))
        .filter(tax => (tax.validFrom === null || tax.validFrom <= today) && (tax.validTo === null || today < tax.validTo))
        .sort((a, b) => a.compoundOrder - b.compoundOrder || a.code.localeCompare(b.code))
        .filter(tax => !seen.has(tax.taxCodeId) && seen.add(tax.taxCodeId))
        .map(tax => ({ name: tax.name, rateBps: tax.kind === 'percent' ? tax.rateBps : null, inclusive: tax.inclusive }));
    }

    return {
      propertyName: place.name,
      roomNumber: place.roomNumber,
      currency: place.currency,
      categories: categories.filter(c => items.some(item => item.categoryId === c.id)),
      items: items.map(item => ({ ...item, priceMinor: String(item.priceMinor) })),
      taxes,
    };
  });
}
