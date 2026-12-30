import type { BlockTicketRoomData, BlockWithTicketData, CreateTicketData, SetTicketStatusData, TicketForBlockData, UpdateTicketData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, sql } from 'drizzle-orm';
import { createBlock, removeBlock } from '@/features/reservations';
import { propertyMember, roomAssignment, venue, venueEquipment } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { TICKET_TRANSITIONS } from '../model';
import { maintenanceTicket } from '../schema';
import 'server-only';

// Maintenance tickets (Unit 3.3, FR-9.4). Anyone with maintenance.create reports one; managers
// (maintenance.manage) assign, edit and move them through the flow. A ticket on a room can take it out
// of order through the room-block service (Unit 2.4); resolving or closing the ticket ends that block.

type Audit = (entry: AuditEntry) => Promise<void>;

const blockReason = (title: string) => `Maintenance: ${title}`.slice(0, 500);

function mayBlock(ctx: TenantContext) {
  if (!can(ctx, 'maintenance.manage') || !can(ctx, 'room.block')) {
    throw new DomainError('FORBIDDEN', 'Taking a room out of order needs a maintenance manager.', { fieldErrors: { block: ['forbidden'] } });
  }
}

async function checkAssignee(ctx: TenantContext, tx: DbExecutor, userId: string | null) {
  if (userId === null) {
    return;
  }
  if (!can(ctx, 'maintenance.manage')) {
    throw new DomainError('FORBIDDEN', 'Only a maintenance manager assigns tickets.', { fieldErrors: { assignedTo: ['forbidden'] } });
  }
  const [member] = await tx
    .select({ userId: propertyMember.userId })
    .from(propertyMember)
    .where(and(eq(propertyMember.orgId, ctx.orgId), eq(propertyMember.propertyId, ctx.propertyId), eq(propertyMember.userId, userId)));
  if (!member) {
    throw new DomainError('VALIDATION_ERROR', 'Tickets go to staff of this property.', { fieldErrors: { assignedTo: ['not_staff'] } });
  }
}

/**
 * A fault in an event venue: the venue must be at the property, and the item one of its own. A ticket about
 * an item carries its name, so the ticket still reads right if the item is later taken off the venue.
 */
async function venueTarget(ctx: TenantContext, tx: DbExecutor, input: CreateTicketData) {
  if (!input.venueId) {
    return input.asset;
  }
  const [place] = await tx
    .select({ id: venue.id })
    .from(venue)
    .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId), eq(venue.id, input.venueId)));
  if (!place) {
    throw new DomainError('NOT_FOUND', 'This venue does not exist at this property.', { fieldErrors: { venueId: ['not_found'] } });
  }
  if (!input.venueEquipmentId) {
    return input.asset;
  }
  const [item] = await tx
    .select({ preset: venueEquipment.preset, name: venueEquipment.name })
    .from(venueEquipment)
    .where(and(eq(venueEquipment.orgId, ctx.orgId), eq(venueEquipment.venueId, input.venueId), eq(venueEquipment.id, input.venueEquipmentId)));
  if (!item) {
    throw new DomainError('NOT_FOUND', 'This item is no longer listed for the venue.', { fieldErrors: { venueEquipmentId: ['not_found'] } });
  }
  return input.asset ?? item.name ?? item.preset;
}

/** Reports a ticket (maintenance.create); a manager can take its room out of order at once. */
export async function createTicket(ctx: TenantContext, tx: DbExecutor, input: CreateTicketData, audit: Audit) {
  await checkAssignee(ctx, tx, input.assignedTo);
  const asset = await venueTarget(ctx, tx, input);
  let blockAssignmentId: string | null = null;
  if (input.block) {
    mayBlock(ctx);
    blockAssignmentId = (await createBlock(ctx, tx, { roomId: input.roomId!, type: 'out_of_order', from: input.block.from, to: input.block.to, reason: blockReason(input.title) }, audit)).id;
  }
  const [ticket] = await tx
    .insert(maintenanceTicket)
    .values({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      roomId: input.roomId,
      venueId: input.venueId,
      venueEquipmentId: input.venueEquipmentId,
      asset,
      title: input.title,
      description: input.description,
      priority: input.priority,
      assignedTo: input.assignedTo,
      blockAssignmentId,
      createdBy: ctx.userId,
    })
    .returning({ id: maintenanceTicket.id });
  await audit({ action: 'maintenance.create', entityType: 'maintenance_ticket', entityId: ticket!.id, after: { ...input, blockAssignmentId } });
  return { id: ticket!.id, blocked: blockAssignmentId !== null };
}

/**
 * Opens a ticket for what an attendant reported on a task (FR-9.3), once per task: reporting again only
 * updates the task's note. Called inside the housekeeping transaction, which audits the report.
 */
export async function ticketFromIssue(tx: DbExecutor, scope: { orgId: string; propertyId: string; userId: string }, issue: { hkTaskId: string; roomId: string; text: string }) {
  const rows = await tx
    .insert(maintenanceTicket)
    .values({
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      roomId: issue.roomId,
      title: issue.text.length > 120 ? `${issue.text.slice(0, 117)}…` : issue.text,
      description: issue.text.length > 120 ? issue.text : null,
      hkTaskId: issue.hkTaskId,
      createdBy: scope.userId,
    })
    .onConflictDoNothing({ target: maintenanceTicket.hkTaskId })
    .returning({ id: maintenanceTicket.id });
  return rows[0]?.id ?? null;
}

async function lockTicket(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [ticket] = await tx
    .select()
    .from(maintenanceTicket)
    .where(and(eq(maintenanceTicket.orgId, ctx.orgId), eq(maintenanceTicket.propertyId, ctx.propertyId), eq(maintenanceTicket.id, id)))
    .for('update');
  if (!ticket) {
    throw new DomainError('NOT_FOUND', 'This ticket does not exist at this property.');
  }
  return ticket;
}

/** Edits a ticket not closed (maintenance.manage). */
export async function updateTicket(ctx: TenantContext, tx: DbExecutor, input: UpdateTicketData, audit: Audit) {
  const ticket = await lockTicket(ctx, tx, input.id);
  if (ticket.status === 'closed') {
    throw new DomainError('CONFLICT', 'A closed ticket can\'t be changed.', { fieldErrors: { status: ['closed'] } });
  }
  await checkAssignee(ctx, tx, input.assignedTo);
  const { id, ...fields } = input;
  await tx.update(maintenanceTicket).set(fields).where(eq(maintenanceTicket.id, id));
  await audit({ action: 'maintenance.update', entityType: 'maintenance_ticket', entityId: id, before: { title: ticket.title, description: ticket.description, priority: ticket.priority, assignedTo: ticket.assignedTo }, after: fields });
  return { id };
}

/** Ends the ticket's out-of-order block from the business date on, if it is still running. */
async function releaseBlock(ctx: TenantContext, tx: DbExecutor, blockId: string | null, audit: Audit) {
  if (!blockId) {
    return false;
  }
  const [block] = await tx
    .select({ releasedAt: roomAssignment.releasedAt, endDate: roomAssignment.endDate })
    .from(roomAssignment)
    .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.id, blockId)));
  if (!block || block.releasedAt || block.endDate <= ctx.businessDate) {
    return false;
  }
  await removeBlock(ctx, tx, { id: blockId }, audit);
  return true;
}

/**
 * Moves a ticket through the flow (maintenance.manage), from the status the user saw. Resolving or
 * closing puts the room back in service: its out-of-order block ends from the business date on.
 */
export async function setTicketStatus(ctx: TenantContext, tx: DbExecutor, input: SetTicketStatusData, audit: Audit) {
  const ticket = await lockTicket(ctx, tx, input.id);
  if (ticket.status !== input.from) {
    throw new DomainError('CONFLICT', 'The ticket changed since you saw it.', { fieldErrors: { status: [ticket.status] } });
  }
  if (!TICKET_TRANSITIONS[ticket.status].includes(input.to)) {
    throw new DomainError('VALIDATION_ERROR', 'A ticket can\'t move to that status from its current one.', { fieldErrors: { to: ['transition'] } });
  }
  const released = input.to === 'resolved' || input.to === 'closed'
    ? await releaseBlock(ctx, tx, ticket.blockAssignmentId, audit)
    : false;
  await tx
    .update(maintenanceTicket)
    .set({
      status: input.to,
      resolvedAt: input.to === 'resolved' ? sql`now()` : input.to === 'closed' ? ticket.resolvedAt : null,
      closedAt: input.to === 'closed' ? sql`now()` : null,
    })
    .where(eq(maintenanceTicket.id, ticket.id));
  await audit({ action: 'maintenance.set_status', entityType: 'maintenance_ticket', entityId: ticket.id, before: { status: ticket.status }, after: { status: input.to, blockReleased: released } });
  return { id: ticket.id, status: input.to, blockReleased: released };
}

/** Takes an open ticket's room out of order (maintenance.manage and room.block), if it isn't already. */
export async function blockTicketRoom(ctx: TenantContext, tx: DbExecutor, input: BlockTicketRoomData, audit: Audit) {
  mayBlock(ctx);
  const ticket = await lockTicket(ctx, tx, input.id);
  if (!ticket.roomId) {
    throw new DomainError('VALIDATION_ERROR', 'This ticket isn\'t about a room.', { fieldErrors: { roomId: ['none'] } });
  }
  if (ticket.status !== 'open' && ticket.status !== 'in_progress') {
    throw new DomainError('CONFLICT', 'Only an open ticket can take its room out of order.', { fieldErrors: { status: [ticket.status] } });
  }
  if (ticket.blockAssignmentId) {
    const [current] = await tx.select({ releasedAt: roomAssignment.releasedAt, endDate: roomAssignment.endDate }).from(roomAssignment).where(eq(roomAssignment.id, ticket.blockAssignmentId));
    if (current && !current.releasedAt && current.endDate > ctx.businessDate) {
      throw new DomainError('CONFLICT', 'The room is already out of order for this ticket.', { fieldErrors: { block: ['active'] } });
    }
  }
  const block = await createBlock(ctx, tx, { roomId: ticket.roomId, type: 'out_of_order', from: input.from, to: input.to, reason: blockReason(ticket.title) }, audit);
  await tx.update(maintenanceTicket).set({ blockAssignmentId: block.id }).where(eq(maintenanceTicket.id, ticket.id));
  await audit({ action: 'maintenance.block_room', entityType: 'maintenance_ticket', entityId: ticket.id, after: { blockAssignmentId: block.id, from: input.from, to: input.to } });
  return { id: ticket.id, blockAssignmentId: block.id };
}

/** The ticket's title from a block's reason: its first line, cut to the title's length. */
const titleFrom = (reason: string) => reason.trim().split('\n')[0]!.trim().slice(0, 120);

/**
 * A plain out-of-order block that is still running and has no ticket, under its row lock: what a ticket
 * can take over. NOT_FOUND for any other row; CONFLICT when it ended or already has a ticket.
 */
async function lockOpenBlock(ctx: TenantContext, tx: DbExecutor, blockId: string) {
  const [block] = await tx
    .select({ id: roomAssignment.id, roomId: roomAssignment.roomId, endDate: roomAssignment.endDate, releasedAt: roomAssignment.releasedAt, reason: roomAssignment.blockReason })
    .from(roomAssignment)
    .where(and(
      eq(roomAssignment.orgId, ctx.orgId),
      eq(roomAssignment.propertyId, ctx.propertyId),
      eq(roomAssignment.id, blockId),
      eq(roomAssignment.kind, 'block'),
      eq(roomAssignment.blockType, 'out_of_order'),
    ))
    .for('update');
  if (!block) {
    throw new DomainError('NOT_FOUND', 'This out-of-order block does not exist at this property.', { fieldErrors: { blockId: ['not_found'] } });
  }
  if (block.releasedAt || block.endDate <= ctx.businessDate) {
    throw new DomainError('CONFLICT', 'This block has ended: the room is back in service.', { fieldErrors: { blockId: ['ended'] } });
  }
  const [linked] = await tx
    .select({ id: maintenanceTicket.id })
    .from(maintenanceTicket)
    .where(and(eq(maintenanceTicket.orgId, ctx.orgId), eq(maintenanceTicket.blockAssignmentId, block.id)));
  if (linked) {
    throw new DomainError('CONFLICT', 'This block already has a maintenance ticket.', { fieldErrors: { blockId: ['has_ticket'] } });
  }
  return block;
}

async function insertBlockTicket(ctx: TenantContext, tx: DbExecutor, block: { id: string; roomId: string }, fields: { title: string; description: string | null; priority: CreateTicketData['priority']; assignedTo: string | null }) {
  const [ticket] = await tx
    .insert(maintenanceTicket)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, roomId: block.roomId, asset: null, ...fields, blockAssignmentId: block.id, createdBy: ctx.userId })
    .returning({ id: maintenanceTicket.id });
  return ticket!.id;
}

/**
 * Opens a ticket for a room already out of order by a plain block (maintenance.create). The ticket takes
 * the block over: resolving or closing it ends the block, as for a block the ticket made. No new block
 * and no inventory change, so it needs no room.block.
 */
export async function openTicketForBlock(ctx: TenantContext, tx: DbExecutor, input: TicketForBlockData, audit: Audit) {
  await checkAssignee(ctx, tx, input.assignedTo);
  const block = await lockOpenBlock(ctx, tx, input.blockId);
  const { blockId: _blockId, ...fields } = input;
  const id = await insertBlockTicket(ctx, tx, block, fields);
  await audit({ action: 'maintenance.ticket_for_block', entityType: 'maintenance_ticket', entityId: id, after: { ...fields, roomId: block.roomId, blockAssignmentId: block.id } });
  return { id, blockAssignmentId: block.id };
}

/**
 * Takes a room out of order with a ticket for it, in one transaction (maintenance.create and room.block):
 * the block as the Room blocks page makes it, with its reason, then a ticket titled from that reason
 * that owns the block.
 */
export async function blockRoomWithTicket(ctx: TenantContext, tx: DbExecutor, input: BlockWithTicketData, audit: Audit) {
  if (!can(ctx, 'room.block')) {
    throw new DomainError('FORBIDDEN', 'Taking a room out of order needs room.block.', { fieldErrors: { block: ['forbidden'] } });
  }
  const block = await createBlock(ctx, tx, { roomId: input.roomId, type: 'out_of_order', from: input.from, to: input.to, reason: input.reason }, audit);
  const reason = input.reason.trim();
  const title = titleFrom(reason);
  const fields = { title: title.length >= 3 ? title : reason.slice(0, 120), description: reason === title ? null : reason, priority: input.priority, assignedTo: null };
  const id = await insertBlockTicket(ctx, tx, { id: block.id, roomId: input.roomId }, fields);
  await audit({ action: 'maintenance.report_out_of_order', entityType: 'maintenance_ticket', entityId: id, after: { ...fields, roomId: input.roomId, blockAssignmentId: block.id, from: input.from, to: input.to } });
  return { id, blockAssignmentId: block.id };
}
