import type { AssignRoomData, AutoAssignData, CreateBlockData, RemoveBlockData, UnassignRoomData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gt, gte, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { room, roomTypeInventory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { reservation, roomAssignment } from '../schema';
import 'server-only';

// Rooms for reservations and blocks (PRD FR-3.3, FR-7.2 service, FR-7.3; ADR-005). A hold is an active
// `room_assignment` row: a reservation's room for part or all of its stay, or a block. Holds are never
// edited: a change releases the row and inserts its replacement, so moves and splits keep their history.
// Every write locks the room row first, so two people placing guests in one room queue up; the gist
// EXCLUDE is the final guard (→ ROOM_CONFLICT).

type Audit = (entry: AuditEntry) => Promise<void>;
type Hold = { id: string; roomId: string; startDate: string; endDate: string };
type Range = { start: string; end: string };

const active = isNull(roomAssignment.releasedAt);
/** Holds that take a room: everything but out-of-service blocks, which only flag it (FR-3.3). */
const takesRoom = or(isNull(roomAssignment.blockType), ne(roomAssignment.blockType, 'out_of_service'))!;
const overlaps = (range: Range) => and(lt(roomAssignment.startDate, range.end), gt(roomAssignment.endDate, range.start));
const later = (a: string, b: string) => (a > b ? a : b);
const earlier = (a: string, b: string) => (a < b ? a : b);

/** The room under its row lock. */
export async function lockRoom(tx: DbExecutor, ctx: TenantContext, roomId: string) {
  const [row] = await tx
    .select({ id: room.id, number: room.number, roomTypeId: room.roomTypeId, isActive: room.isActive, hkStatus: room.hkStatus })
    .from(room)
    .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.id, roomId)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This room does not exist at this property.', { fieldErrors: { roomId: ['not_found'] } });
  }
  if (!row.isActive) {
    throw new DomainError('CONFLICT', 'This room is inactive.', { fieldErrors: { roomId: ['inactive'] } });
  }
  return row;
}

/** What holds a room on any night of `range` (out-of-service blocks only with `includeOutOfService`). */
export async function holdsOn(tx: DbExecutor, ctx: TenantContext, roomId: string, range: Range, options: { exceptReservation?: string; includeOutOfService?: boolean } = {}) {
  return tx
    .select({
      kind: roomAssignment.kind,
      blockType: roomAssignment.blockType,
      startDate: roomAssignment.startDate,
      endDate: roomAssignment.endDate,
      confirmationNo: reservation.confirmationNo,
    })
    .from(roomAssignment)
    .leftJoin(reservation, eq(reservation.id, roomAssignment.reservationId))
    .where(and(
      eq(roomAssignment.orgId, ctx.orgId),
      eq(roomAssignment.roomId, roomId),
      active,
      overlaps(range),
      options.includeOutOfService ? undefined : takesRoom,
      options.exceptReservation ? or(isNull(roomAssignment.reservationId), ne(roomAssignment.reservationId, options.exceptReservation)) : undefined,
    ))
    .orderBy(asc(roomAssignment.startDate));
}

export function roomConflict(holders: Awaited<ReturnType<typeof holdsOn>>) {
  return new DomainError('ROOM_CONFLICT', 'This room is already taken for some of these nights.', {
    fieldErrors: {
      roomId: ['occupied'],
      holders: holders.map(h => (h.kind === 'reservation' ? h.confirmationNo! : h.blockType!)),
      nights: holders.map(h => `${h.startDate}/${h.endDate}`),
    },
  });
}

export async function reservationHolds(tx: DbExecutor, ctx: TenantContext, reservationId: string): Promise<Hold[]> {
  return tx
    .select({ id: roomAssignment.id, roomId: roomAssignment.roomId, startDate: roomAssignment.startDate, endDate: roomAssignment.endDate })
    .from(roomAssignment)
    .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.reservationId, reservationId), active))
    .orderBy(asc(roomAssignment.startDate));
}

async function release(tx: DbExecutor, id: string) {
  await tx.update(roomAssignment).set({ releasedAt: sql`now()` }).where(eq(roomAssignment.id, id));
}

async function insertHold(tx: DbExecutor, ctx: TenantContext, values: { roomId: string; reservationId: string; start: string; end: string }) {
  await tx.insert(roomAssignment).values({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    roomId: values.roomId,
    kind: 'reservation',
    reservationId: values.reservationId,
    startDate: values.start,
    endDate: values.end,
    createdBy: ctx.userId,
  });
}

/** Keeps a reservation's holds only on the nights of `keep` (nothing when null), trimming the rest. */
async function clipHolds(tx: DbExecutor, ctx: TenantContext, reservationId: string, keep: Range | null) {
  for (const hold of await reservationHolds(tx, ctx, reservationId)) {
    const start = keep ? later(hold.startDate, keep.start) : hold.endDate;
    const end = keep ? earlier(hold.endDate, keep.end) : hold.endDate;
    if (start === hold.startDate && end === hold.endDate) {
      continue;
    }
    await release(tx, hold.id);
    if (start < end) {
      await insertHold(tx, ctx, { roomId: hold.roomId, reservationId, start, end });
    }
  }
}

/** The rooms a reservation holds, for audit entries: `204 2026-12-08/2026-12-10`. */
async function describeHolds(tx: DbExecutor, ctx: TenantContext, reservationId: string) {
  const rows = await tx
    .select({ number: room.number, startDate: roomAssignment.startDate, endDate: roomAssignment.endDate })
    .from(roomAssignment)
    .innerJoin(room, eq(room.id, roomAssignment.roomId))
    .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.reservationId, reservationId), active))
    .orderBy(asc(roomAssignment.startDate));
  return rows.map(r => `${r.number} ${r.startDate}/${r.endDate}`);
}

/**
 * Follows a reservation's change of stay (Unit 2.3): another room type releases every hold; otherwise holds
 * are trimmed to the new stay, and a stay that grows keeps its room on the new nights when that room is
 * free (else those nights are left unassigned for the front desk). Cancel and no-show keep only the nights
 * before the business date.
 */
export async function followStay(tx: DbExecutor, ctx: TenantContext, reservationId: string, before: Range, after: Range | null) {
  await clipHolds(tx, ctx, reservationId, after);
  if (!after) {
    return;
  }
  const holds = await reservationHolds(tx, ctx, reservationId);
  const last = holds.at(-1);
  if (last && last.endDate === before.end && after.end > before.end) {
    await lockRoom(tx, ctx, last.roomId);
    const extra = { start: last.endDate, end: after.end };
    if ((await holdsOn(tx, ctx, last.roomId, extra, { exceptReservation: reservationId })).length === 0) {
      await release(tx, last.id);
      await insertHold(tx, ctx, { roomId: last.roomId, reservationId, start: last.startDate, end: after.end });
    }
  }
  const first = (await reservationHolds(tx, ctx, reservationId))[0];
  if (first && first.startDate === before.start && after.start < before.start) {
    await lockRoom(tx, ctx, first.roomId);
    const extra = { start: after.start, end: first.startDate };
    if ((await holdsOn(tx, ctx, first.roomId, extra, { exceptReservation: reservationId })).length === 0) {
      await release(tx, first.id);
      await insertHold(tx, ctx, { roomId: first.roomId, reservationId, start: after.start, end: first.endDate });
    }
  }
}

/** The reservation under its row lock; only confirmed and in-house stays have rooms to place. */
async function lockStay(tx: DbExecutor, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select({ id: reservation.id, status: reservation.status, arrival: reservation.arrival, departure: reservation.departure, roomTypeId: reservation.roomTypeId, confirmationNo: reservation.confirmationNo })
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This reservation does not exist at this property.', { fieldErrors: { reservationId: ['not_found'] } });
  }
  if (row.status !== 'confirmed' && row.status !== 'checked_in') {
    throw new DomainError('CONFLICT', 'Only a confirmed or in-house reservation has a room.', { fieldErrors: { status: [row.status] } });
  }
  return row;
}

/** The first night that can still change: past nights keep the room they had. */
function changeFrom(ctx: TenantContext, stay: { arrival: string; departure: string }, from: string | null) {
  const earliest = later(stay.arrival, ctx.businessDate);
  const start = from ?? earliest;
  if (start < earliest || start >= stay.departure) {
    throw new DomainError('VALIDATION_ERROR', 'Choose a night of the stay from the business date on.', { fieldErrors: { from: ['outside_stay'], date: [earliest] } });
  }
  return start;
}

const bumpVersion = (tx: DbExecutor, id: string) =>
  tx.update(reservation).set({ version: sql`${reservation.version} + 1` }).where(eq(reservation.id, id)).returning({ version: reservation.version });

/**
 * Puts a reservation in a room from `from` (default: arrival, or the business date for a stay in progress)
 * to departure. Nights before `from` keep their room, so a mid-stay move splits the stay across two rooms.
 * The room must be of the reservation's type (a change of type is a modification, FR-6.3).
 */
export async function assignRoom(ctx: TenantContext, tx: DbExecutor, input: AssignRoomData, audit: Audit) {
  const stay = await lockStay(tx, ctx, input.reservationId);
  const start = changeFrom(ctx, stay, input.from);
  const target = await lockRoom(tx, ctx, input.roomId);
  if (target.roomTypeId !== stay.roomTypeId) {
    throw new DomainError('CONFLICT', 'This room is of another room type. Change the room type first.', { fieldErrors: { roomId: ['wrong_type'] } });
  }
  const range = { start, end: stay.departure };
  const holders = await holdsOn(tx, ctx, target.id, range, { exceptReservation: stay.id });
  if (holders.length > 0) {
    throw roomConflict(holders);
  }
  const before = await describeHolds(tx, ctx, stay.id);
  const current = await reservationHolds(tx, ctx, stay.id);
  if (current.some(h => h.roomId === target.id && h.startDate <= start && h.endDate === stay.departure)) {
    await audit({ action: 'reservation.assign_room', entityType: 'reservation', entityId: stay.id, reason: 'unchanged' });
    const [unchanged] = await tx.select({ version: reservation.version }).from(reservation).where(eq(reservation.id, stay.id));
    return { id: stay.id, version: unchanged!.version, changed: false, outOfService: false };
  }
  await clipHolds(tx, ctx, stay.id, { start: stay.arrival, end: start });
  // A move back into the room held just before `from` joins the two pieces
  const previous = (await reservationHolds(tx, ctx, stay.id)).find(h => h.endDate === start && h.roomId === target.id);
  if (previous) {
    await release(tx, previous.id);
  }
  await insertHold(tx, ctx, { roomId: target.id, reservationId: stay.id, start: previous?.startDate ?? start, end: stay.departure });
  const outOfService = (await holdsOn(tx, ctx, target.id, range, { includeOutOfService: true })).some(h => h.blockType === 'out_of_service');
  const [bumped] = await bumpVersion(tx, stay.id);
  await audit({
    action: 'reservation.assign_room',
    entityType: 'reservation',
    entityId: stay.id,
    before: { rooms: before },
    after: { rooms: await describeHolds(tx, ctx, stay.id), ...(outOfService && { outOfService: true }) },
  });
  return { id: stay.id, version: bumped!.version, changed: true, outOfService };
}

/** Takes the room away from `from` on (default: every night that can still change). */
export async function unassignRoom(ctx: TenantContext, tx: DbExecutor, input: UnassignRoomData, audit: Audit) {
  const stay = await lockStay(tx, ctx, input.reservationId);
  const start = changeFrom(ctx, stay, input.from);
  const before = await describeHolds(tx, ctx, stay.id);
  await clipHolds(tx, ctx, stay.id, start > stay.arrival ? { start: stay.arrival, end: start } : null);
  const [bumped] = await bumpVersion(tx, stay.id);
  await audit({ action: 'reservation.unassign_room', entityType: 'reservation', entityId: stay.id, before: { rooms: before }, after: { rooms: await describeHolds(tx, ctx, stay.id) } });
  return { id: stay.id, version: bumped!.version };
}

const HK_PREFERENCE = sql`case ${room.hkStatus} when 'inspected' then 0 when 'clean' then 1 when 'pickup' then 2 else 3 end`;

/**
 * Gives every confirmed arrival of `date` without a room the best free room of its type for its whole stay
 * (FR-7.3): inspected before clean before the rest, then by room number. Longer stays are placed first,
 * since they are the hardest to fit. Rooms with any block, out of service included, are skipped.
 */
export async function autoAssign(ctx: TenantContext, tx: DbExecutor, input: AutoAssignData, audit: Audit) {
  if (input.date < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Choose the business date or later.', { fieldErrors: { date: ['past'] } });
  }
  const arrivals = await tx
    .select({ id: reservation.id, confirmationNo: reservation.confirmationNo, roomTypeId: reservation.roomTypeId, arrival: reservation.arrival, departure: reservation.departure })
    .from(reservation)
    .where(and(
      eq(reservation.orgId, ctx.orgId),
      eq(reservation.propertyId, ctx.propertyId),
      eq(reservation.arrival, input.date),
      eq(reservation.status, 'confirmed'),
      notExists(tx.select({ one: sql`1` }).from(roomAssignment).where(and(eq(roomAssignment.reservationId, reservation.id), active))),
    ))
    .orderBy(desc(sql`${reservation.departure} - ${reservation.arrival}`), asc(reservation.createdAt))
    .for('update', { of: reservation });

  const assigned: string[] = [];
  const left: string[] = [];
  for (const arrival of arrivals) {
    // Placed by someone else while this waited for the lock
    if ((await reservationHolds(tx, ctx, arrival.id)).length > 0) {
      continue;
    }
    const range = { start: arrival.arrival, end: arrival.departure };
    const candidates = await tx
      .select({ id: room.id, number: room.number })
      .from(room)
      .where(and(
        eq(room.orgId, ctx.orgId),
        eq(room.propertyId, ctx.propertyId),
        eq(room.roomTypeId, arrival.roomTypeId),
        eq(room.isActive, true),
        notExists(tx.select({ one: sql`1` }).from(roomAssignment).where(and(eq(roomAssignment.roomId, room.id), active, overlaps(range)))),
      ))
      .orderBy(HK_PREFERENCE, sql`length(${room.number})`, asc(room.number));
    let placed = false;
    for (const candidate of candidates) {
      // Someone may have taken it since the read: check again under the room's lock
      await lockRoom(tx, ctx, candidate.id);
      if ((await holdsOn(tx, ctx, candidate.id, range, { includeOutOfService: true })).length === 0) {
        await insertHold(tx, ctx, { roomId: candidate.id, reservationId: arrival.id, start: range.start, end: range.end });
        await bumpVersion(tx, arrival.id);
        assigned.push(`${arrival.confirmationNo} ${candidate.number}`);
        placed = true;
        break;
      }
    }
    if (!placed) {
      left.push(arrival.confirmationNo);
    }
  }
  await audit({ action: 'reservation.auto_assign', entityType: 'property', entityId: ctx.propertyId, after: { date: input.date, assigned, unassigned: left } });
  return { assigned: assigned.length, unassigned: left };
}

/**
 * Blocks a room for `[from, to)` (FR-3.3). Out of order takes it out of inventory (`out_of_order + 1` on its
 * type's nights) and out of the rooms that can be assigned, so it fails if the room is assigned on those
 * nights (ROOM_CONFLICT) or the type would be oversold (CONFLICT, move reservations first). Out of service
 * only flags the room: it stays sellable and assignable.
 */
export async function createBlock(ctx: TenantContext, tx: DbExecutor, input: CreateBlockData, audit: Audit) {
  if (input.from < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'A block starts on the business date or later.', { fieldErrors: { from: ['past'], date: [ctx.businessDate] } });
  }
  const last = horizonEnd(ctx.businessDate);
  if (addDays(input.to, -1) > last) {
    throw new DomainError('VALIDATION_ERROR', 'A block ends within the sellable horizon.', { fieldErrors: { to: ['beyond_horizon'], date: [last] } });
  }
  const target = await lockRoom(tx, ctx, input.roomId);
  const range = { start: input.from, end: input.to };
  if (input.type === 'out_of_order') {
    const holders = await holdsOn(tx, ctx, target.id, range);
    if (holders.length > 0) {
      throw roomConflict(holders);
    }
    const nights = daysBetween(input.from, input.to);
    const full = await tx
      .select({ night: roomTypeInventory.stayDate })
      .from(roomTypeInventory)
      .where(and(
        eq(roomTypeInventory.orgId, ctx.orgId),
        eq(roomTypeInventory.roomTypeId, target.roomTypeId),
        gte(roomTypeInventory.stayDate, input.from),
        lt(roomTypeInventory.stayDate, input.to),
        sql`${roomTypeInventory.sold} > ${roomTypeInventory.physical} - ${roomTypeInventory.outOfOrder} - 1 + ${roomTypeInventory.overbookAllowance}`,
      ))
      .orderBy(asc(roomTypeInventory.stayDate));
    if (full.length > 0) {
      throw new DomainError('CONFLICT', 'Taking this room out would oversell its room type. Move reservations to another type first.', {
        fieldErrors: { roomId: ['oversold'], nights: full.map(f => f.night) },
      });
    }
    const updated = await tx
      .update(roomTypeInventory)
      .set({ outOfOrder: sql`${roomTypeInventory.outOfOrder} + 1` })
      .where(and(eq(roomTypeInventory.orgId, ctx.orgId), eq(roomTypeInventory.roomTypeId, target.roomTypeId), gte(roomTypeInventory.stayDate, input.from), lt(roomTypeInventory.stayDate, input.to)))
      .returning({ night: roomTypeInventory.stayDate });
    if (updated.length !== nights) {
      throw new Error(`Inventory rows missing for an out-of-order block on room type ${target.roomTypeId}`);
    }
    if (nights > 0) {
      await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId: target.roomTypeId, from: input.from, to: addDays(input.to, -1), availabilityOnly: true });
    }
  } else {
    const overlapping = (await holdsOn(tx, ctx, target.id, range, { includeOutOfService: true })).filter(h => h.blockType === 'out_of_service');
    if (overlapping.length > 0) {
      throw roomConflict(overlapping);
    }
  }
  const [block] = await tx.insert(roomAssignment).values({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    roomId: target.id,
    kind: 'block',
    blockType: input.type,
    blockReason: input.reason,
    startDate: input.from,
    endDate: input.to,
    createdBy: ctx.userId,
  }).returning({ id: roomAssignment.id });
  await audit({ action: 'room.block', entityType: 'room', entityId: target.id, after: { number: target.number, type: input.type, from: input.from, to: input.to }, reason: input.reason });
  return { id: block!.id };
}

/** Ends a block from the business date on (its past nights stay as history) and returns the room to inventory. */
export async function removeBlock(ctx: TenantContext, tx: DbExecutor, input: RemoveBlockData, audit: Audit) {
  const [block] = await tx
    .select()
    .from(roomAssignment)
    .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.propertyId, ctx.propertyId), eq(roomAssignment.id, input.id), eq(roomAssignment.kind, 'block')))
    .for('update');
  if (!block || block.releasedAt) {
    throw new DomainError('NOT_FOUND', 'This block does not exist or has already been removed.', { fieldErrors: { id: ['not_found'] } });
  }
  if (block.endDate <= ctx.businessDate) {
    throw new DomainError('CONFLICT', 'This block has already ended.', { fieldErrors: { id: ['ended'] } });
  }
  // An inactive room can still have its block removed, so no lockRoom() here
  const [target] = await tx.select({ number: room.number, roomTypeId: room.roomTypeId }).from(room).where(eq(room.id, block.roomId)).for('update');
  const from = later(block.startDate, ctx.businessDate);
  await release(tx, block.id);
  if (block.startDate < from) {
    await tx.insert(roomAssignment).values({
      orgId: block.orgId,
      propertyId: block.propertyId,
      roomId: block.roomId,
      kind: 'block',
      blockType: block.blockType,
      blockReason: block.blockReason,
      startDate: block.startDate,
      endDate: from,
      createdBy: ctx.userId,
    });
  }
  if (block.blockType === 'out_of_order') {
    await tx
      .update(roomTypeInventory)
      .set({ outOfOrder: sql`${roomTypeInventory.outOfOrder} - 1` })
      .where(and(eq(roomTypeInventory.orgId, ctx.orgId), eq(roomTypeInventory.roomTypeId, target!.roomTypeId), gte(roomTypeInventory.stayDate, from), lt(roomTypeInventory.stayDate, block.endDate)));
    await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId: target!.roomTypeId, from, to: addDays(block.endDate, -1), availabilityOnly: true });
  }
  await audit({ action: 'room.unblock', entityType: 'room', entityId: block.roomId, before: { number: target!.number, type: block.blockType, from: block.startDate, to: block.endDate }, after: { endsOn: from } });
  return { id: block.id };
}
