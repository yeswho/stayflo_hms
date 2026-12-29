import type { AssignTasksData, AutoSplitData, GenerateTasksData, ReportIssueData, SkipTaskData, TaskData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { moveRoomStatus } from '@/features/inventory';
import { ticketFromIssue } from '@/features/maintenance';
import { propertyMember, reservation, room, roomAssignment } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { isOwnRecordsOnly } from '@/server/rbac';
import { addDays } from '@/utils/BusinessDate';
import { CLEANING_TYPES, splitByWeight, TASK_ROLES, TASK_WEIGHT } from '../model';
import { hkTask } from '../schema';
import 'server-only';

// Housekeeping tasks (Unit 3.2, FR-9.2, FR-9.3). A day's tasks are generated from the stays (night audit
// will call generateTasks when it opens a day; until then a supervisor does), split between attendants,
// and worked from the attendant's phone. Finishing a task moves the room through the status machine.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };
type TaskType = typeof hkTask.$inferSelect.type;

/** The rooms of each task type for a business date, from the room holds of the stays. */
async function roomsFor(tx: DbExecutor, scope: Scope, date: string) {
  const holds = await tx
    .select({ roomId: roomAssignment.roomId, start: roomAssignment.startDate, end: roomAssignment.endDate, status: reservation.status, arrival: reservation.arrival, departure: reservation.departure })
    .from(roomAssignment)
    .innerJoin(reservation, and(eq(reservation.orgId, roomAssignment.orgId), eq(reservation.id, roomAssignment.reservationId)))
    .where(and(
      eq(roomAssignment.orgId, scope.orgId),
      eq(roomAssignment.propertyId, scope.propertyId),
      isNull(roomAssignment.releasedAt),
      inArray(reservation.status, ['confirmed', 'checked_in', 'checked_out']),
      lte(reservation.arrival, date),
      sql`${reservation.departure} >= ${date}`,
    ));
  const covers = (h: { start: string; end: string }, night: string) => h.start <= night && h.end > night;
  const rooms: Record<'departure' | 'stayover' | 'inspection', Set<string>> = { departure: new Set(), stayover: new Set(), inspection: new Set() };
  for (const h of holds) {
    if (h.departure === date && h.status !== 'confirmed' && covers(h, addDays(date, -1))) {
      rooms.departure.add(h.roomId);
    } else if (h.status === 'checked_in' && h.arrival < date && h.departure > date && covers(h, date)) {
      rooms.stayover.add(h.roomId);
    } else if (h.status === 'confirmed' && h.arrival === date && covers(h, date)) {
      rooms.inspection.add(h.roomId);
    }
  }
  return rooms;
}

/** Rooms whose guest is due out (today or overdue) and hasn't checked out: not ready for a departure clean. */
export async function guestStillIn(tx: DbExecutor, scope: Scope, date: string) {
  const holds = await tx
    .select({ roomId: roomAssignment.roomId, start: roomAssignment.startDate, end: roomAssignment.endDate, departure: reservation.departure })
    .from(roomAssignment)
    .innerJoin(reservation, and(eq(reservation.orgId, roomAssignment.orgId), eq(reservation.id, roomAssignment.reservationId)))
    .where(and(
      eq(roomAssignment.orgId, scope.orgId),
      eq(roomAssignment.propertyId, scope.propertyId),
      isNull(roomAssignment.releasedAt),
      eq(reservation.status, 'checked_in'),
      lte(reservation.departure, date),
    ));
  return new Set(holds.filter(h => h.start <= addDays(h.departure, -1) && h.end > addDays(h.departure, -1)).map(h => h.roomId));
}

/**
 * Creates the business date's tasks (hk.assign): a departure clean for each room a guest leaves today, a
 * stayover service for each room a guest stays on in, and an inspection of each room an arrival holds.
 * Idempotent through unique(room, date, type): running it again adds only what is new since.
 */
export async function generateTasks(ctx: TenantContext, tx: DbExecutor, input: GenerateTasksData, audit: Audit) {
  if (input.date !== ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Tasks are generated for the business date.', { fieldErrors: { date: ['not_today'] } });
  }
  const rooms = await roomsFor(tx, ctx, input.date);
  const rows = (Object.keys(rooms) as (keyof typeof rooms)[]).flatMap(type =>
    [...rooms[type]].map(roomId => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, roomId, businessDate: input.date, type })));
  const created = rows.length === 0
    ? []
    : await tx.insert(hkTask).values(rows).onConflictDoNothing().returning({ id: hkTask.id, type: hkTask.type });
  const count = (type: TaskType) => created.filter(c => c.type === type).length;
  const result = { created: created.length, departure: count('departure'), stayover: count('stayover'), inspection: count('inspection') };
  await audit({ action: 'hk_task.generate', entityType: 'property', entityId: ctx.propertyId, after: { date: input.date, ...result } });
  return result;
}

/** The departure clean a check-out leaves for today (FR-8.4), unless it is already there. */
export async function ensureDepartureTask(tx: DbExecutor, scope: Scope, roomId: string, date: string) {
  await tx.insert(hkTask).values({ orgId: scope.orgId, propertyId: scope.propertyId, roomId, businessDate: date, type: 'departure' }).onConflictDoNothing();
}

/** The members who can be given tasks at this property (housekeeping roles). */
async function assignees(tx: DbExecutor, scope: Scope, userIds: string[]) {
  const rows = await tx
    .select({ userId: propertyMember.userId })
    .from(propertyMember)
    .where(and(eq(propertyMember.orgId, scope.orgId), eq(propertyMember.propertyId, scope.propertyId), inArray(propertyMember.userId, userIds), inArray(propertyMember.role, [...TASK_ROLES])));
  return new Set(rows.map(r => r.userId));
}

/** Gives open tasks of the business date to one housekeeper, or takes them back (hk.assign). */
export async function assignTasks(ctx: TenantContext, tx: DbExecutor, input: AssignTasksData, audit: Audit) {
  if (input.userId !== null && !(await assignees(tx, ctx, [input.userId])).has(input.userId)) {
    throw new DomainError('VALIDATION_ERROR', 'Tasks go to housekeeping staff of this property.', { fieldErrors: { userId: ['not_housekeeping'] } });
  }
  const updated = await tx
    .update(hkTask)
    .set({ assignedTo: input.userId })
    .where(and(
      eq(hkTask.orgId, ctx.orgId),
      eq(hkTask.propertyId, ctx.propertyId),
      inArray(hkTask.id, input.taskIds),
      eq(hkTask.businessDate, ctx.businessDate),
      inArray(hkTask.status, ['pending', 'in_progress']),
    ))
    .returning({ id: hkTask.id });
  if (updated.length !== new Set(input.taskIds).size) {
    throw new DomainError('CONFLICT', 'Some of these tasks are finished, skipped or not today\'s.', { fieldErrors: { taskIds: ['closed'] } });
  }
  await audit({ action: 'hk_task.assign', entityType: 'property', entityId: ctx.propertyId, after: { taskIds: input.taskIds, userId: input.userId } });
  return { assigned: updated.length };
}

/**
 * Splits the business date's cleaning tasks not yet started between housekeepers (hk.assign), in runs of
 * neighbouring rooms of about equal work (a departure counts double). Earlier assignments of those tasks
 * are replaced; started and inspection tasks keep theirs.
 */
export async function autoSplit(ctx: TenantContext, tx: DbExecutor, input: AutoSplitData, audit: Audit) {
  if (input.date !== ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Tasks are split for the business date.', { fieldErrors: { date: ['not_today'] } });
  }
  const allowed = await assignees(tx, ctx, input.userIds);
  if (input.userIds.some(id => !allowed.has(id))) {
    throw new DomainError('VALIDATION_ERROR', 'Tasks go to housekeeping staff of this property.', { fieldErrors: { userIds: ['not_housekeeping'] } });
  }
  const tasks = await tx
    .select({ id: hkTask.id, type: hkTask.type })
    .from(hkTask)
    .innerJoin(room, eq(room.id, hkTask.roomId))
    .where(and(
      eq(hkTask.orgId, ctx.orgId),
      eq(hkTask.propertyId, ctx.propertyId),
      eq(hkTask.businessDate, input.date),
      eq(hkTask.status, 'pending'),
      inArray(hkTask.type, [...CLEANING_TYPES]),
    ))
    .orderBy(sql`${room.floor} nulls last`, sql`length(${room.number})`, room.number)
    .for('update', { of: hkTask });
  const groups = splitByWeight(tasks.map(t => TASK_WEIGHT[t.type as keyof typeof TASK_WEIGHT]), input.userIds.length);
  const split = input.userIds.map((userId, g) => {
    const mine = tasks.filter((_, i) => groups[i] === g);
    return { userId, ids: mine.map(t => t.id), weight: mine.reduce((sum, t) => sum + TASK_WEIGHT[t.type as keyof typeof TASK_WEIGHT], 0) };
  });
  for (const group of split.filter(s => s.ids.length > 0)) {
    await tx.update(hkTask).set({ assignedTo: group.userId }).where(and(eq(hkTask.orgId, ctx.orgId), inArray(hkTask.id, group.ids)));
  }
  const result = split.map(s => ({ userId: s.userId, tasks: s.ids.length, weight: s.weight }));
  await audit({ action: 'hk_task.auto_split', entityType: 'property', entityId: ctx.propertyId, after: { date: input.date, split: result } });
  return { split: result };
}

/** Locks a task of the business date the user may work on: attendants only their own. */
async function workable(ctx: TenantContext, tx: DbExecutor, taskId: string) {
  const [task] = await tx
    .select()
    .from(hkTask)
    .where(and(eq(hkTask.orgId, ctx.orgId), eq(hkTask.propertyId, ctx.propertyId), eq(hkTask.id, taskId)))
    .for('update');
  if (!task) {
    throw new DomainError('NOT_FOUND', 'This task does not exist at this property.');
  }
  if (isOwnRecordsOnly(ctx, 'hk.update_status') && task.assignedTo !== ctx.userId) {
    throw new DomainError('FORBIDDEN', 'This task isn\'t yours.', { fieldErrors: { taskId: ['not_own'] } });
  }
  if (task.businessDate !== ctx.businessDate) {
    throw new DomainError('CONFLICT', 'This task is from another day.', { fieldErrors: { date: ['past'] } });
  }
  return task;
}

const now = sql`now()`;

/** The attendant starts a task (hk.update_status). */
export async function startTask(ctx: TenantContext, tx: DbExecutor, input: TaskData, audit: Audit) {
  const task = await workable(ctx, tx, input.taskId);
  if (task.status !== 'pending') {
    throw new DomainError('CONFLICT', 'This task isn\'t waiting to start.', { fieldErrors: { status: [task.status] } });
  }
  await tx.update(hkTask).set({ status: 'in_progress', startedAt: now }).where(eq(hkTask.id, task.id));
  await audit({ action: 'hk_task.start', entityType: 'hk_task', entityId: task.id });
  return { id: task.id, status: 'in_progress' as const };
}

/**
 * Finishes a task (hk.update_status), started or not. A clean makes the room clean (from dirty or
 * pick-up; a room already clean or inspected stays so); a departure clean waits until the guest is out.
 * An inspection makes a clean room inspected, and is a supervisor's: attendants can't finish one.
 */
export async function finishTask(ctx: TenantContext, tx: DbExecutor, input: TaskData, audit: Audit) {
  const task = await workable(ctx, tx, input.taskId);
  if (task.status !== 'pending' && task.status !== 'in_progress') {
    throw new DomainError('CONFLICT', 'This task is already closed.', { fieldErrors: { status: [task.status] } });
  }
  const scope = { orgId: ctx.orgId, propertyId: ctx.propertyId, userId: ctx.userId };
  let roomStatus;
  if (task.type === 'inspection') {
    if (isOwnRecordsOnly(ctx, 'hk.update_status')) {
      throw new DomainError('FORBIDDEN', 'Only a supervisor can inspect a room.', { fieldErrors: { taskId: ['inspect'] } });
    }
    roomStatus = await moveRoomStatus(tx, scope, task.roomId, 'inspected', 'hk_task');
  } else {
    if (task.type === 'departure' && (await guestStillIn(tx, ctx, ctx.businessDate)).has(task.roomId)) {
      throw new DomainError('CONFLICT', 'The guest hasn\'t checked out of this room yet.', { fieldErrors: { guest: ['in'] } });
    }
    const [current] = await tx.select({ hk: room.hkStatus }).from(room).where(and(eq(room.orgId, ctx.orgId), eq(room.id, task.roomId)));
    roomStatus = current && (current.hk === 'dirty' || current.hk === 'pickup')
      ? await moveRoomStatus(tx, scope, task.roomId, 'clean', 'hk_task')
      : { from: current?.hk, to: current?.hk, changed: false };
  }
  await tx
    .update(hkTask)
    .set({ status: 'done', startedAt: sql`coalesce(${hkTask.startedAt}, now())`, finishedAt: now, finishedBy: ctx.userId })
    .where(eq(hkTask.id, task.id));
  await audit({ action: 'hk_task.done', entityType: 'hk_task', entityId: task.id, after: { type: task.type, room: roomStatus } });
  return { id: task.id, status: 'done' as const, roomStatus: roomStatus.to };
}

/**
 * Closes the business date's open tasks a Room board move has made moot (FR-9.1 with FR-9.2): a room
 * marked clean has had its departure clean or stayover service; one marked inspected has had its
 * inspection too. A departure clean stays open while the guest is still in: check-out dirties the room
 * again and its task is the one that counts. Each closed task is marked as done on the board, with who.
 */
export async function closeTasksOnBoard(tx: DbExecutor, scope: Scope & { userId: string; businessDate: string }, roomId: string, to: 'clean' | 'inspected', audit: Audit) {
  const types: TaskType[] = to === 'inspected' ? ['departure', 'stayover', 'inspection'] : ['departure', 'stayover'];
  const stillIn = (await guestStillIn(tx, scope, scope.businessDate)).has(roomId);
  const closed = await tx
    .update(hkTask)
    .set({ status: 'done', startedAt: sql`coalesce(${hkTask.startedAt}, now())`, finishedAt: now, finishedBy: scope.userId, finishedOnBoard: true })
    .where(and(
      eq(hkTask.orgId, scope.orgId),
      eq(hkTask.propertyId, scope.propertyId),
      eq(hkTask.roomId, roomId),
      eq(hkTask.businessDate, scope.businessDate),
      inArray(hkTask.status, ['pending', 'in_progress']),
      inArray(hkTask.type, stillIn ? types.filter(type => type !== 'departure') : types),
    ))
    .returning({ id: hkTask.id, type: hkTask.type });
  for (const task of closed) {
    await audit({ action: 'hk_task.done', entityType: 'hk_task', entityId: task.id, after: { type: task.type, onBoard: true, room: to } });
  }
  return closed.map(task => task.id);
}

/** The attendant reports something that needs maintenance (hk.update_status), which opens a ticket. */
export async function reportIssue(ctx: TenantContext, tx: DbExecutor, input: ReportIssueData, audit: Audit) {
  const task = await workable(ctx, tx, input.taskId);
  await tx.update(hkTask).set({ issue: input.issue, issueAt: now }).where(eq(hkTask.id, task.id));
  // The first report on a task opens a maintenance ticket for its room (FR-9.3, Unit 3.3)
  const ticketId = await ticketFromIssue(tx, { orgId: ctx.orgId, propertyId: ctx.propertyId, userId: ctx.userId }, { hkTaskId: task.id, roomId: task.roomId, text: input.issue });
  await audit({ action: 'hk_task.issue', entityType: 'hk_task', entityId: task.id, after: { issue: input.issue, ticketId } });
  return { id: task.id, ticketId };
}

/** A supervisor skips a task not done, e.g. the guest declined service (hk.assign). */
export async function skipTask(ctx: TenantContext, tx: DbExecutor, input: SkipTaskData, audit: Audit) {
  const [task] = await tx
    .select({ id: hkTask.id, status: hkTask.status, businessDate: hkTask.businessDate })
    .from(hkTask)
    .where(and(eq(hkTask.orgId, ctx.orgId), eq(hkTask.propertyId, ctx.propertyId), eq(hkTask.id, input.taskId)))
    .for('update');
  if (!task) {
    throw new DomainError('NOT_FOUND', 'This task does not exist at this property.');
  }
  if ((task.status !== 'pending' && task.status !== 'in_progress') || task.businessDate !== ctx.businessDate) {
    throw new DomainError('CONFLICT', 'Only today\'s open tasks can be skipped.', { fieldErrors: { status: [task.status] } });
  }
  await tx.update(hkTask).set({ status: 'skipped', notes: input.reason }).where(eq(hkTask.id, task.id));
  await audit({ action: 'hk_task.skip', entityType: 'hk_task', entityId: task.id, after: { reason: input.reason } });
  return { id: task.id, status: 'skipped' as const };
}
