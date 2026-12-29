import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { hkTask, orgMember, propertyMember, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays } from '@/utils/BusinessDate';
import { CLEANING_TYPES, TASK_ROLES } from './model';
import { guestStillIn } from './service/tasks';
import 'server-only';

// Housekeeping reads (Unit 3.1): the room status board.

export type BoardRoom = {
  id: string;
  number: string;
  floor: string | null;
  roomTypeCode: string;
  hkStatus: 'clean' | 'dirty' | 'inspected' | 'pickup';
  /** Occupied: a guest is in for tonight. Due out: a guest in the room leaves today (or was due earlier). */
  occupancy: 'vacant' | 'occupied' | 'due_out';
  /** A confirmed arrival of today holds the room tonight. */
  arrival: boolean;
  /** Tonight's block, if any. */
  block: { type: 'out_of_order' | 'out_of_service'; reason: string } | null;
  /** Who has today's cleaning task for the room (Unit 3.2), if anyone. */
  attendant: string | null;
};

/**
 * Every active room with its housekeeping status, occupancy and tonight's block (PRD FR-9.1), for the
 * business date. Four reads: rooms, tonight's blocks, the room holds of guests in the house or arriving
 * today, and today's cleaning tasks (for the attendant). A guest's room is the one held on tonight's night, or on their last night if they are
 * due out.
 */
export function getRoomStatusBoard(ctx: TenantContext): Promise<BoardRoom[]> {
  const today = ctx.businessDate;
  return withTenant(ctx, async (tx) => {
    const rooms = await tx
      .select({ id: room.id, number: room.number, floor: room.floor, roomTypeCode: roomType.code, hkStatus: room.hkStatus })
      .from(room)
      .innerJoin(roomType, eq(roomType.id, room.roomTypeId))
      .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)))
      .orderBy(sql`${room.floor} nulls last`, sql`length(${room.number})`, room.number);
    const blocks = await tx
      .select({ roomId: roomAssignment.roomId, type: roomAssignment.blockType, reason: roomAssignment.blockReason })
      .from(roomAssignment)
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        eq(roomAssignment.kind, 'block'),
        isNull(roomAssignment.releasedAt),
        lte(roomAssignment.startDate, today),
        gt(roomAssignment.endDate, today),
      ));
    const holds = await tx
      .select({ roomId: roomAssignment.roomId, start: roomAssignment.startDate, end: roomAssignment.endDate, status: reservation.status, arrival: reservation.arrival, departure: reservation.departure })
      .from(roomAssignment)
      .innerJoin(reservation, and(eq(reservation.orgId, roomAssignment.orgId), eq(reservation.id, roomAssignment.reservationId)))
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        isNull(roomAssignment.releasedAt),
        or(
          eq(reservation.status, 'checked_in'),
          and(eq(reservation.status, 'confirmed'), eq(reservation.arrival, today)),
        ),
      ));

    const occupancy = new Map<string, BoardRoom['occupancy']>();
    const arriving = new Set<string>();
    for (const h of holds) {
      if (h.status === 'confirmed') {
        if (h.start <= today && h.end > today) {
          arriving.add(h.roomId);
        }
        continue;
      }
      const night = h.departure > today ? today : addDays(h.departure, -1);
      if (h.start <= night && h.end > night) {
        // Due out wins over occupied: the room needs a departure clean today either way
        occupancy.set(h.roomId, h.departure <= today ? 'due_out' : (occupancy.get(h.roomId) ?? 'occupied'));
      }
    }
    const blockOf = new Map(blocks.map(b => [b.roomId, b]));
    const cleaning = await tx
      .select({ roomId: hkTask.roomId, assignedTo: hkTask.assignedTo })
      .from(hkTask)
      .where(and(eq(hkTask.orgId, ctx.orgId), eq(hkTask.propertyId, ctx.propertyId), eq(hkTask.businessDate, today), inArray(hkTask.type, [...CLEANING_TYPES])));
    const attendantOf = new Map(cleaning.filter(c => c.assignedTo).map(c => [c.roomId, c.assignedTo]));

    return rooms.map((r) => {
      const block = blockOf.get(r.id);
      return {
        ...r,
        occupancy: occupancy.get(r.id) ?? 'vacant',
        arrival: arriving.has(r.id),
        block: block?.type ? { type: block.type, reason: block.reason ?? '' } : null,
        attendant: attendantOf.get(r.id) ?? null,
      };
    });
  });
}

export type Housekeeper = { userId: string; name: string };

/** Members who can be given tasks here (housekeeping roles), by name. */
export function getHousekeepers(ctx: TenantContext): Promise<Housekeeper[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ userId: propertyMember.userId, displayName: orgMember.displayName, email: orgMember.email })
      .from(propertyMember)
      .innerJoin(orgMember, and(eq(orgMember.orgId, propertyMember.orgId), eq(orgMember.userId, propertyMember.userId)))
      .where(and(eq(propertyMember.orgId, ctx.orgId), eq(propertyMember.propertyId, ctx.propertyId), inArray(propertyMember.role, [...TASK_ROLES]), eq(orgMember.status, 'active')))
      .orderBy(asc(orgMember.displayName), asc(orgMember.email));
    return rows.map(r => ({ userId: r.userId, name: r.displayName ?? r.email ?? r.userId }));
  });
}

export type TaskRow = {
  id: string;
  type: 'departure' | 'stayover' | 'inspection' | 'turndown';
  status: 'pending' | 'in_progress' | 'done' | 'inspected' | 'skipped';
  roomId: string;
  roomNumber: string;
  floor: string | null;
  roomTypeCode: string;
  hkStatus: BoardRoom['hkStatus'];
  assignedTo: string | null;
  notes: string | null;
  issue: string | null;
  /** Closed by a Room board move to clean or inspected, not worked as a task. */
  finishedOnBoard: boolean;
  /** A departure whose guest hasn't checked out yet: not ready to clean. */
  guestIn: boolean;
};

function taskRows(ctx: TenantContext, only: string | null): Promise<TaskRow[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: hkTask.id,
        type: hkTask.type,
        status: hkTask.status,
        roomId: hkTask.roomId,
        roomNumber: room.number,
        floor: room.floor,
        roomTypeCode: roomType.code,
        hkStatus: room.hkStatus,
        assignedTo: hkTask.assignedTo,
        notes: hkTask.notes,
        issue: hkTask.issue,
        finishedOnBoard: hkTask.finishedOnBoard,
      })
      .from(hkTask)
      .innerJoin(room, eq(room.id, hkTask.roomId))
      .innerJoin(roomType, eq(roomType.id, room.roomTypeId))
      .where(and(
        eq(hkTask.orgId, ctx.orgId),
        eq(hkTask.propertyId, ctx.propertyId),
        eq(hkTask.businessDate, ctx.businessDate),
        only === null ? undefined : eq(hkTask.assignedTo, only),
      ))
      .orderBy(sql`${room.floor} nulls last`, sql`length(${room.number})`, room.number, hkTask.type);
    const stillIn = await guestStillIn(tx, ctx, ctx.businessDate);
    return rows.map(r => ({ ...r, guestIn: r.type === 'departure' && stillIn.has(r.roomId) }));
  });
}

/**
 * The user's own tasks for the business date (FR-9.3): what an attendant's phone shows. Assignment is
 * the "own" of hk.read for attendants, so this is all of the housekeeping data they see.
 */
export function getMyTasks(ctx: TenantContext): Promise<TaskRow[]> {
  return taskRows(ctx, ctx.userId);
}

/** Every task of the business date, for the supervisor's assignment page (hk.assign). */
export function getTaskList(ctx: TenantContext): Promise<TaskRow[]> {
  return taskRows(ctx, null);
}
