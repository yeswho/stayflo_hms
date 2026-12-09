import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { orgMember, propertyMember, room, roomAssignment } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { maintenanceTicket } from './schema';
import 'server-only';

// Maintenance reads (Unit 3.3).

export type TicketView = {
  id: string;
  title: string;
  description: string | null;
  priority: 'urgent' | 'high' | 'normal' | 'low';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  room: { id: string; number: string } | null;
  asset: string | null;
  assignedTo: string | null;
  /** The ticket's out-of-order block, while it hasn't ended: [from, to). */
  block: { from: string; to: string } | null;
  /** Opened from an attendant's reported issue. */
  fromTask: boolean;
  createdBy: string;
  createdAt: string;
};

const RECENT_CLOSED = 50;

/**
 * The property's tickets: every one not closed, and the most recently closed (FR-9.4). Each with its
 * room and its out-of-order block while that still runs.
 */
export function getTickets(ctx: TenantContext): Promise<TicketView[]> {
  return withTenant(ctx, async (tx) => {
    const columns = {
      id: maintenanceTicket.id,
      title: maintenanceTicket.title,
      description: maintenanceTicket.description,
      priority: maintenanceTicket.priority,
      status: maintenanceTicket.status,
      roomId: maintenanceTicket.roomId,
      roomNumber: room.number,
      asset: maintenanceTicket.asset,
      assignedTo: maintenanceTicket.assignedTo,
      blockId: maintenanceTicket.blockAssignmentId,
      hkTaskId: maintenanceTicket.hkTaskId,
      createdBy: maintenanceTicket.createdBy,
      createdAt: maintenanceTicket.createdAt,
    };
    const scope = and(eq(maintenanceTicket.orgId, ctx.orgId), eq(maintenanceTicket.propertyId, ctx.propertyId));
    const open = await tx
      .select(columns)
      .from(maintenanceTicket)
      .leftJoin(room, eq(room.id, maintenanceTicket.roomId))
      .where(and(scope, ne(maintenanceTicket.status, 'closed')))
      .orderBy(asc(maintenanceTicket.createdAt));
    const closed = await tx
      .select(columns)
      .from(maintenanceTicket)
      .leftJoin(room, eq(room.id, maintenanceTicket.roomId))
      .where(and(scope, eq(maintenanceTicket.status, 'closed')))
      .orderBy(desc(maintenanceTicket.closedAt))
      .limit(RECENT_CLOSED);
    const rows = [...open, ...closed];
    const blockIds = rows.flatMap(r => (r.blockId ? [r.blockId] : []));
    const blocks = blockIds.length === 0
      ? []
      : await tx
          .select({ id: roomAssignment.id, from: roomAssignment.startDate, to: roomAssignment.endDate, releasedAt: roomAssignment.releasedAt })
          .from(roomAssignment)
          .where(and(eq(roomAssignment.orgId, ctx.orgId), inArray(roomAssignment.id, blockIds)));
    const live = new Map(blocks.filter(b => !b.releasedAt && b.to > ctx.businessDate).map(b => [b.id, { from: b.from, to: b.to }]));

    return rows.map(r => ({
      id: r.id,
      title: r.title,
      description: r.description,
      priority: r.priority,
      status: r.status,
      room: r.roomId && r.roomNumber ? { id: r.roomId, number: r.roomNumber } : null,
      asset: r.asset,
      assignedTo: r.assignedTo,
      block: r.blockId ? live.get(r.blockId) ?? null : null,
      fromTask: r.hkTaskId !== null,
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
    }));
  });
}

export type StaffMember = { userId: string; name: string };

/** Everyone with a role at the property, by name: who a ticket can go to, and who reported one. */
export function getPropertyStaff(ctx: TenantContext): Promise<StaffMember[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ userId: propertyMember.userId, displayName: orgMember.displayName, email: orgMember.email })
      .from(propertyMember)
      .innerJoin(orgMember, and(eq(orgMember.orgId, propertyMember.orgId), eq(orgMember.userId, propertyMember.userId)))
      .where(and(eq(propertyMember.orgId, ctx.orgId), eq(propertyMember.propertyId, ctx.propertyId), eq(orgMember.status, 'active')))
      .orderBy(asc(orgMember.displayName), asc(orgMember.email));
    return rows.map(r => ({ userId: r.userId, name: r.displayName ?? r.email ?? r.userId }));
  });
}

/** Active rooms to report a ticket on. */
export function getTicketRooms(ctx: TenantContext) {
  return withTenant(ctx, tx => tx
    .select({ id: room.id, number: room.number })
    .from(room)
    .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)))
    .orderBy(sql`length(${room.number})`, asc(room.number)));
}
