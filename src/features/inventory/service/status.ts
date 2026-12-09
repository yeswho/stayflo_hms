import type { HkStatus, SetHkStatusData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { isOwnRecordsOnly } from '@/server/rbac';
import { HK_TRANSITIONS } from '../model';
import { room, roomStatusLog } from '../schema';
import 'server-only';

// Housekeeping status of rooms (PRD FR-9.1, Unit 3.1): the status machine in model.ts, applied with a
// compare-and-set on the status the user saw, and every change written to room_status_log.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

function lockRoom(tx: DbExecutor, scope: Scope, roomId: string) {
  return tx
    .select({ id: room.id, number: room.number, hkStatus: room.hkStatus, isActive: room.isActive })
    .from(room)
    .where(and(eq(room.orgId, scope.orgId), eq(room.propertyId, scope.propertyId), eq(room.id, roomId)))
    .for('update')
    .then(rows => rows[0]);
}

async function write(tx: DbExecutor, scope: Scope, roomId: string, from: HkStatus, to: HkStatus, by: string, source: string | null) {
  await tx.update(room).set({ hkStatus: to }).where(and(eq(room.orgId, scope.orgId), eq(room.id, roomId)));
  await tx.insert(roomStatusLog).values({ orgId: scope.orgId, propertyId: scope.propertyId, roomId, field: 'hk_status', from, to, by, source });
}

/**
 * Moves a room's housekeeping status on the board (hk.update_status). The move must be one the machine
 * allows from the status the user saw, which must still be the room's. Inspecting is a supervisor's
 * check, so staff limited to their own rooms (attendants) can't do it; they move their rooms by finishing
 * their tasks (moveRoomStatus) instead.
 */
export async function setHkStatus(ctx: TenantContext, tx: DbExecutor, input: SetHkStatusData, audit: Audit) {
  const ownOnly = isOwnRecordsOnly(ctx, 'hk.update_status');
  if (ownOnly && input.to === 'inspected') {
    throw new DomainError('FORBIDDEN', 'Only a supervisor can inspect a room.', { fieldErrors: { to: ['inspect'] } });
  }
  // Attendants move their rooms by finishing their tasks (Unit 3.2), not on the board
  if (ownOnly) {
    throw new DomainError('FORBIDDEN', 'Change the room through your task.', { fieldErrors: { roomId: ['not_own'] } });
  }
  const current = await lockRoom(tx, ctx, input.roomId);
  if (!current || !current.isActive) {
    throw new DomainError('NOT_FOUND', 'This room does not exist at this property.');
  }
  if (current.hkStatus !== input.from) {
    throw new DomainError('CONFLICT', 'The room\'s status changed since you saw it.', { fieldErrors: { hkStatus: [current.hkStatus] } });
  }
  if (!HK_TRANSITIONS[input.from].includes(input.to)) {
    throw new DomainError('VALIDATION_ERROR', 'A room can\'t move to that status from its current one.', { fieldErrors: { to: ['transition'] } });
  }
  await write(tx, ctx, current.id, input.from, input.to, ctx.userId, null);
  await audit({ action: 'room.set_hk_status', entityType: 'room', entityId: current.id, before: { hkStatus: input.from }, after: { hkStatus: input.to } });
  return { roomId: current.id, number: current.number, hkStatus: input.to };
}

/**
 * Marks the room a guest just left dirty (FR-8.4), logged with its source. A check-out isn't refused by
 * the machine: whatever the room's status, it is dirty once the guest is gone. Already dirty: no change.
 */
export async function markRoomDirty(tx: DbExecutor, scope: Scope & { userId: string }, roomId: string, source: string) {
  const current = await lockRoom(tx, scope, roomId);
  if (!current || current.hkStatus === 'dirty') {
    return;
  }
  await write(tx, scope, roomId, current.hkStatus, 'dirty', scope.userId, source);
}

/**
 * Moves a room's status as the result of other work (a finished housekeeping task, Unit 3.2), through the
 * same machine and log as the board. Already there: no change. A move the machine doesn't allow from where
 * the room is now is a CONFLICT naming the room's status.
 */
export async function moveRoomStatus(tx: DbExecutor, scope: Scope & { userId: string }, roomId: string, to: HkStatus, source: string) {
  const current = await lockRoom(tx, scope, roomId);
  if (!current) {
    throw new DomainError('NOT_FOUND', 'This room does not exist at this property.');
  }
  if (current.hkStatus === to) {
    return { from: current.hkStatus, to, changed: false };
  }
  if (!HK_TRANSITIONS[current.hkStatus].includes(to)) {
    throw new DomainError('CONFLICT', `The room is ${current.hkStatus}, so it can't become ${to}.`, { fieldErrors: { hkStatus: [current.hkStatus] } });
  }
  await write(tx, scope, roomId, current.hkStatus, to, scope.userId, source);
  return { from: current.hkStatus, to, changed: true };
}
