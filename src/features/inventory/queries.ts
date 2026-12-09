import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gte, inArray, lt } from 'drizzle-orm';
import { withTenant } from '@/server/db';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { room, roomType, roomTypeInventory } from './schema';
import { horizonEnd } from './service/inventory';
import 'server-only';

const byRoomNumber = (a: { number: string }, b: { number: string }) => a.number.localeCompare(b.number, 'en', { numeric: true });

/** Rooms page: every room type and room of the property, inactive ones included. */
export function getRoomSetup(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const types = await tx
      .select({
        id: roomType.id,
        code: roomType.code,
        name: roomType.name,
        baseOccupancy: roomType.baseOccupancy,
        maxOccupancy: roomType.maxOccupancy,
        maxAdults: roomType.maxAdults,
        maxChildren: roomType.maxChildren,
        sort: roomType.sort,
        isActive: roomType.isActive,
      })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId)))
      .orderBy(asc(roomType.sort), asc(roomType.code));

    const rooms = await tx
      .select({
        id: room.id,
        number: room.number,
        floor: room.floor,
        roomTypeId: room.roomTypeId,
        features: room.features,
        isActive: room.isActive,
      })
      .from(room)
      .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId)));

    return { types, rooms: rooms.sort(byRoomNumber) };
  });
}

/** Nights shown at once on the inventory page. */
const GRID_NIGHTS = 14;

/** The last first night a full window can start on. */
export const latestGridStart = (businessDate: string) => addDays(horizonEnd(businessDate), 1 - GRID_NIGHTS);

/**
 * Clamps a requested first night (from the URL) to the window the grid can show: from the business date
 * to the last full window before the horizon. Anything unparseable means the business date.
 */
export function gridStart(requested: string | undefined, businessDate: string): string {
  const latest = latestGridStart(businessDate);
  if (!requested || !/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return businessDate;
  }
  try {
    if (daysBetween(businessDate, requested) < 0) {
      return businessDate;
    }
    return daysBetween(requested, latest) < 0 ? latest : requested;
  } catch {
    return businessDate;
  }
}

/**
 * Inventory page: the active room types and their counters for GRID_NIGHTS nights from `from`.
 * A night with no row (not materialized yet) is absent from `nights`.
 */
export function getInventoryGrid(ctx: TenantContext, from: string) {
  const to = addDays(from, GRID_NIGHTS);
  return withTenant(ctx, async (tx) => {
    const types = await tx
      .select({ id: roomType.id, code: roomType.code, name: roomType.name })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)))
      .orderBy(asc(roomType.sort), asc(roomType.code));

    const rows = types.length === 0
      ? []
      : await tx
          .select({
            roomTypeId: roomTypeInventory.roomTypeId,
            night: roomTypeInventory.stayDate,
            physical: roomTypeInventory.physical,
            outOfOrder: roomTypeInventory.outOfOrder,
            sold: roomTypeInventory.sold,
            allowance: roomTypeInventory.overbookAllowance,
          })
          .from(roomTypeInventory)
          .where(and(
            eq(roomTypeInventory.orgId, ctx.orgId),
            inArray(roomTypeInventory.roomTypeId, types.map(type => type.id)),
            gte(roomTypeInventory.stayDate, from),
            lt(roomTypeInventory.stayDate, to),
          ));

    const nights = Array.from({ length: GRID_NIGHTS }, (_, i) => addDays(from, i));
    return {
      from,
      nights,
      horizonEnd: horizonEnd(ctx.businessDate),
      types: types.map(type => ({
        ...type,
        nights: Object.fromEntries(rows
          .filter(row => row.roomTypeId === type.id)
          .map(({ roomTypeId: _id, night, ...counts }) => [night, counts])),
      })),
    };
  });
}
