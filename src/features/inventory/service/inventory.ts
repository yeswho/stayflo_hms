import type { SetOverbookAllowanceData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { HORIZON_DAYS } from '../model';
import { roomType, roomTypeInventory } from '../schema';
import 'server-only';

// Per-night inventory of each room type (PRD FR-3.2, FR-4.4, ADR-005/006). Rows run from the property's
// business date to HORIZON_DAYS ahead. Every change happens inside the caller's transaction, so a room
// change that would oversell a night is rejected together with the room change (ARCHITECTURE §6.3).

type Audit = (entry: AuditEntry) => Promise<void>;

/** The property a change applies to, plus its business date (hotel "today"). */
export type InventoryScope = { orgId: string; propertyId: string; businessDate: string };

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** The last night kept in inventory for a business date. */
export const horizonEnd = (businessDate: string) => addDays(businessDate, HORIZON_DAYS - 1);

/**
 * Creates the missing rows for the property's active room types (or just `roomTypeIds`) for the nights
 * `from` … `to - 1`. `physical` starts at the type's active room count. Idempotent: existing rows are
 * left untouched. Returns the number of rows created.
 */
async function materialize(
  tx: DbExecutor,
  scope: Pick<InventoryScope, 'orgId' | 'propertyId'>,
  from: string,
  to: string,
  roomTypeIds?: string[],
): Promise<number> {
  if (daysBetween(from, to) <= 0) {
    return 0;
  }
  const onlyTypes = roomTypeIds
    ? sql`and rt.id in (${sql.join(roomTypeIds.map(id => sql`${id}::uuid`), sql`, `)})`
    : sql``;
  const result = await tx.execute(sql`
    with created as (
      insert into room_type_inventory (org_id, property_id, room_type_id, stay_date, physical)
      select rt.org_id, rt.property_id, rt.id, night::date,
        (select count(*)::int from room r
          where r.org_id = rt.org_id and r.room_type_id = rt.id and r.is_active)
      from room_type rt
      cross join generate_series(${from}::date, ${to}::date - 1, interval '1 day') as night
      where rt.org_id = ${scope.orgId} and rt.property_id = ${scope.propertyId}::uuid and rt.is_active
        ${onlyTypes}
      on conflict (room_type_id, stay_date) do nothing
      returning 1
    )
    select count(*)::int as n from created`);
  const created = rowsOf<{ n: number }>(result)[0]?.n ?? 0;
  if (created > 0) {
    // New nights are new availability for the channel push (Unit 9.3), which only sends its own window
    await emit(tx, 'ari.changed', { propertyId: scope.propertyId, ...(roomTypeIds?.length === 1 && { roomTypeId: roomTypeIds[0] }), from, to: addDays(to, -1), availabilityOnly: true });
  }
  return created;
}

/** Makes sure the full horizon exists, from the business date. */
export function ensureHorizon(tx: DbExecutor, scope: InventoryScope, roomTypeIds?: string[]) {
  return materialize(tx, scope, scope.businessDate, addDays(scope.businessDate, HORIZON_DAYS), roomTypeIds);
}

/** The first few nights from `from` where `sold` would exceed capacity with `physical` set to `physical`. */
async function oversoldNights(tx: DbExecutor, roomTypeId: string, from: string, change: { physical?: number; allowance?: number; to?: string }) {
  const physical = change.physical ?? sql`${roomTypeInventory.physical}`;
  const allowance = change.allowance ?? sql`${roomTypeInventory.overbookAllowance}`;
  const rows = await tx
    .select({ night: roomTypeInventory.stayDate })
    .from(roomTypeInventory)
    .where(and(
      eq(roomTypeInventory.roomTypeId, roomTypeId),
      gte(roomTypeInventory.stayDate, from),
      change.to ? lte(roomTypeInventory.stayDate, change.to) : undefined,
      sql`${roomTypeInventory.sold} > ${physical} - ${roomTypeInventory.outOfOrder} + ${allowance}`,
    ))
    .orderBy(asc(roomTypeInventory.stayDate))
    .limit(5);
  return rows.map(row => row.night);
}

/**
 * Sets `physical` to the active room count of each room type for every night from the business date on
 * (FR-3.2: adding or removing rooms adjusts future inventory; past nights are history). Called by the room
 * service whenever rooms are added, removed or move between types.
 *
 * Throws CONFLICT, naming the nights, when fewer rooms would leave a night oversold. The CHECK constraint
 * is the backstop for a booking that commits between the check and the update.
 */
export async function recomputePhysical(tx: DbExecutor, scope: InventoryScope, roomTypeIds: string[]) {
  // Ascending ids: two concurrent recomputes lock inventory rows in the same order
  const ids = [...new Set(roomTypeIds)].sort();
  await ensureHorizon(tx, scope, ids);

  for (const id of ids) {
    const counted = await tx.execute(sql`
      select count(*)::int as n from room
      where org_id = ${scope.orgId} and room_type_id = ${id}::uuid and is_active`);
    const physical = rowsOf<{ n: number }>(counted)[0]?.n ?? 0;

    const oversold = await oversoldNights(tx, id, scope.businessDate, { physical });
    if (oversold.length > 0) {
      throw new DomainError('CONFLICT', `Rooms of this type are already sold on ${oversold.join(', ')}. Move those reservations first.`, {
        fieldErrors: { inventory: ['oversold'], nights: oversold },
      });
    }

    await tx
      .update(roomTypeInventory)
      .set({ physical })
      .where(and(
        eq(roomTypeInventory.orgId, scope.orgId),
        eq(roomTypeInventory.roomTypeId, id),
        gte(roomTypeInventory.stayDate, scope.businessDate),
        sql`${roomTypeInventory.physical} <> ${physical}`,
      ));
    await emit(tx, 'ari.changed', { propertyId: scope.propertyId, roomTypeId: id, from: scope.businessDate, to: horizonEnd(scope.businessDate), availabilityOnly: true });
  }
}

/**
 * Sets the overbooking allowance for a room type over `from` … `to` (FR-4.4, ADR-006). The nights must lie
 * between the business date and the horizon. Lowering the allowance below what is already sold is refused.
 */
export async function setOverbookAllowance(ctx: TenantContext, tx: DbExecutor, input: SetOverbookAllowanceData, audit: Audit) {
  const [type] = await tx
    .select({ id: roomType.id, code: roomType.code, isActive: roomType.isActive })
    .from(roomType)
    .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.id, input.roomTypeId)));
  if (!type) {
    throw new DomainError('NOT_FOUND', 'This room type does not exist at this property.');
  }
  if (!type.isActive) {
    throw new DomainError('CONFLICT', 'This room type is inactive. Reactivate it first.', { fieldErrors: { roomTypeId: ['inactive'] } });
  }
  if (input.from < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Past nights can\'t be changed.', { fieldErrors: { from: ['past'] } });
  }
  const last = horizonEnd(ctx.businessDate);
  if (input.to > last) {
    throw new DomainError('VALIDATION_ERROR', `Inventory is kept until ${last}.`, { fieldErrors: { to: ['beyond_horizon'], horizon: [last] } });
  }

  const scope = { orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate };
  await ensureHorizon(tx, scope, [type.id]);

  const oversold = await oversoldNights(tx, type.id, input.from, { allowance: input.allowance, to: input.to });
  if (oversold.length > 0) {
    throw new DomainError('CONFLICT', `More rooms are already sold on ${oversold.join(', ')} than this allows.`, {
      fieldErrors: { allowance: ['below_sold'], nights: oversold },
    });
  }

  const previous = await tx
    .selectDistinct({ allowance: roomTypeInventory.overbookAllowance })
    .from(roomTypeInventory)
    .where(and(eq(roomTypeInventory.roomTypeId, type.id), gte(roomTypeInventory.stayDate, input.from), lte(roomTypeInventory.stayDate, input.to)));

  const updated = await tx
    .update(roomTypeInventory)
    .set({ overbookAllowance: input.allowance })
    .where(and(
      eq(roomTypeInventory.orgId, ctx.orgId),
      eq(roomTypeInventory.roomTypeId, type.id),
      gte(roomTypeInventory.stayDate, input.from),
      lte(roomTypeInventory.stayDate, input.to),
    ))
    .returning({ night: roomTypeInventory.stayDate });
  const nights = daysBetween(input.from, input.to) + 1;
  if (updated.length !== nights) {
    // ensureHorizon created every night in range, so this means a bug, not bad input
    throw new Error(`Expected ${nights} inventory rows for ${type.code}, updated ${updated.length}`);
  }

  await audit({
    action: 'inventory.overbook_allowance_set',
    entityType: 'room_type',
    entityId: type.id,
    before: { allowances: previous.map(row => row.allowance).sort((a, b) => a - b) },
    after: { from: input.from, to: input.to, allowance: input.allowance, nights },
  });
  return { roomTypeId: type.id, nights };
}

/**
 * A deliberate overbooking (Unit 9.4, `reservation.overbook`): raises the allowance of `roomTypeId` on
 * each of `nights` just enough to sell `rooms` more, so the capacity CHECK still holds for the sale. Nights
 * that already have room are left as they are. Returns the nights raised, with their new allowance.
 */
export async function makeRoomFor(ctx: TenantContext, tx: DbExecutor, input: { roomTypeId: string; nights: string[]; rooms: number; reason: string }, audit: Audit) {
  if (input.nights.length === 0) {
    return [];
  }
  const raised = await tx
    .update(roomTypeInventory)
    .set({ overbookAllowance: sql`${roomTypeInventory.sold} + ${input.rooms} - (${roomTypeInventory.physical} - ${roomTypeInventory.outOfOrder})` })
    .where(and(
      eq(roomTypeInventory.orgId, ctx.orgId),
      eq(roomTypeInventory.roomTypeId, input.roomTypeId),
      inArray(roomTypeInventory.stayDate, input.nights),
      sql`${roomTypeInventory.physical} - ${roomTypeInventory.outOfOrder} + ${roomTypeInventory.overbookAllowance} - ${roomTypeInventory.sold} < ${input.rooms}`,
    ))
    .returning({ night: roomTypeInventory.stayDate, allowance: roomTypeInventory.overbookAllowance });
  if (raised.length > 0) {
    await audit({ action: 'inventory.overbook', entityType: 'room_type', entityId: input.roomTypeId, after: { nights: raised.sort((a, b) => a.night.localeCompare(b.night)) }, reason: input.reason });
  }
  return raised;
}
