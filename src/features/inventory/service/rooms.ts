import type {
  BulkAddRoomsData,
  CreateRoomData,
  CreateRoomTypeData,
  SetActiveData,
  UpdateRoomData,
  UpdateRoomTypeData,
} from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, count, eq, inArray, ne } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { assertWithinLimits } from '@/server/planLimits';
import { bulkRoomNumbers } from '../model';
import { room, roomType } from '../schema';
import { ensureHorizon, horizonEnd, recomputePhysical } from './inventory';
import 'server-only';

// Room types and rooms of the context's property (PRD FR-3.1). Every query filters by org and property;
// RLS backs up the org filter. Neither is ever deleted: they are deactivated, because reservations,
// rates and inventory (Units 1.2–2.4) will reference them. Every change to which rooms are active, or to
// their type, recomputes the per-night inventory in the same transaction (service/inventory.ts).

type Audit = (entry: AuditEntry) => Promise<void>;

const inventoryScope = (ctx: TenantContext) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate });

const scoped = <T extends typeof roomType | typeof room>(table: T, ctx: TenantContext) =>
  and(eq(table.orgId, ctx.orgId), eq(table.propertyId, ctx.propertyId));

const notFound = (what: 'room type' | 'room') =>
  new DomainError('NOT_FOUND', `This ${what} does not exist at this property.`);

async function assertCodeFree(ctx: TenantContext, tx: DbExecutor, code: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: roomType.id })
    .from(roomType)
    .where(and(scoped(roomType, ctx), eq(roomType.code, code), exceptId ? ne(roomType.id, exceptId) : undefined));
  if (taken) {
    throw new DomainError('CONFLICT', 'Another room type already uses this code.', { fieldErrors: { code: ['taken'] } });
  }
}

async function assertNumbersFree(ctx: TenantContext, tx: DbExecutor, numbers: string[], field: string, exceptId?: string) {
  const taken = await tx
    .select({ number: room.number })
    .from(room)
    .where(and(scoped(room, ctx), inArray(room.number, numbers), exceptId ? ne(room.id, exceptId) : undefined));
  if (taken.length > 0) {
    const list = taken.map(r => r.number).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    throw new DomainError('CONFLICT', `These room numbers already exist: ${list.join(', ')}.`, {
      fieldErrors: { [field]: ['taken'], taken: list },
    });
  }
}

/** The room type, which must belong to the property and be active to receive rooms. */
async function activeRoomType(ctx: TenantContext, tx: DbExecutor, id: string) {
  const [type] = await tx
    .select({ id: roomType.id, code: roomType.code, isActive: roomType.isActive })
    .from(roomType)
    .where(and(scoped(roomType, ctx), eq(roomType.id, id)));
  if (!type) {
    throw notFound('room type');
  }
  if (!type.isActive) {
    throw new DomainError('CONFLICT', 'This room type is inactive. Reactivate it first.', { fieldErrors: { roomTypeId: ['inactive'] } });
  }
  return type;
}

/** What an import (Unit 6.4) passes to tag what it creates, so a rollback can find it. */
export type ImportTag = { importBatchId?: string };

export async function createRoomType(ctx: TenantContext, tx: DbExecutor, input: CreateRoomTypeData, audit: Audit, tag: ImportTag = {}) {
  await assertCodeFree(ctx, tx, input.code);

  const [created] = await tx
    .insert(roomType)
    .values({ ...input, orgId: ctx.orgId, propertyId: ctx.propertyId, importBatchId: tag.importBatchId ?? null })
    .returning({ id: roomType.id });
  await ensureHorizon(tx, inventoryScope(ctx), [created!.id]);

  await audit({ action: 'room_type.created', entityType: 'room_type', entityId: created!.id, after: input });
  return { id: created!.id };
}

export async function updateRoomType(ctx: TenantContext, tx: DbExecutor, input: UpdateRoomTypeData, audit: Audit) {
  const { id, ...fields } = input;
  const [before] = await tx
    .select({
      code: roomType.code,
      name: roomType.name,
      baseOccupancy: roomType.baseOccupancy,
      maxOccupancy: roomType.maxOccupancy,
      maxAdults: roomType.maxAdults,
      maxChildren: roomType.maxChildren,
      sort: roomType.sort,
    })
    .from(roomType)
    .where(and(scoped(roomType, ctx), eq(roomType.id, id)))
    .for('update');
  if (!before) {
    throw notFound('room type');
  }
  await assertCodeFree(ctx, tx, fields.code, id);

  // Lowering occupancy limits doesn't touch existing bookings; reservations validate against
  // the limits when they are created or changed (Unit 2.2).
  await tx.update(roomType).set(fields).where(and(scoped(roomType, ctx), eq(roomType.id, id)));

  const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter(key => before[key] !== fields[key]);
  await audit({
    action: 'room_type.updated',
    entityType: 'room_type',
    entityId: id,
    before: Object.fromEntries(changed.map(key => [key, before[key]])),
    after: Object.fromEntries(changed.map(key => [key, fields[key]])),
  });
  return { id, changed };
}

/** Deactivating a room type requires its rooms to be moved or deactivated first. */
export async function setRoomTypeActive(ctx: TenantContext, tx: DbExecutor, input: SetActiveData, audit: Audit) {
  if (!input.active) {
    const [rooms] = await tx
      .select({ n: count() })
      .from(room)
      .where(and(scoped(room, ctx), eq(room.roomTypeId, input.id), eq(room.isActive, true)));
    if (rooms!.n > 0) {
      throw new DomainError('CONFLICT', `${rooms!.n} active rooms still use this room type. Move or deactivate them first.`);
    }
  }

  const [updated] = await tx
    .update(roomType)
    .set({ isActive: input.active })
    .where(and(scoped(roomType, ctx), eq(roomType.id, input.id)))
    .returning({ id: roomType.id });
  if (!updated) {
    throw notFound('room type');
  }
  if (input.active) {
    // Nights since deactivation were never created; physical is 0 until rooms are reactivated
    await ensureHorizon(tx, inventoryScope(ctx), [input.id]);
  }
  // An inactive room type sells nothing on any channel (Unit 9.3)
  await emit(tx, 'ari.changed', { propertyId: ctx.propertyId, roomTypeId: input.id, from: ctx.businessDate, to: horizonEnd(ctx.businessDate), availabilityOnly: true });

  await audit({
    action: input.active ? 'room_type.reactivated' : 'room_type.deactivated',
    entityType: 'room_type',
    entityId: input.id,
    after: { isActive: input.active },
  });
  return { id: input.id, active: input.active };
}

export async function createRoom(ctx: TenantContext, tx: DbExecutor, input: CreateRoomData, audit: Audit, tag: ImportTag = {}) {
  await activeRoomType(ctx, tx, input.roomTypeId);
  await assertNumbersFree(ctx, tx, [input.number], 'number');
  await assertWithinLimits(tx, ctx.orgId, { rooms: 1 });

  const [created] = await tx
    .insert(room)
    .values({ ...input, orgId: ctx.orgId, propertyId: ctx.propertyId, importBatchId: tag.importBatchId ?? null })
    .returning({ id: room.id });
  await recomputePhysical(tx, inventoryScope(ctx), [input.roomTypeId]);

  await audit({ action: 'room.created', entityType: 'room', entityId: created!.id, after: input });
  return { id: created!.id };
}

export async function bulkAddRooms(ctx: TenantContext, tx: DbExecutor, input: BulkAddRoomsData, audit: Audit) {
  await activeRoomType(ctx, tx, input.roomTypeId);
  const numbers = bulkRoomNumbers(input);
  await assertNumbersFree(ctx, tx, numbers, 'from');
  await assertWithinLimits(tx, ctx.orgId, { rooms: numbers.length });

  const created = await tx
    .insert(room)
    .values(numbers.map(number => ({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      roomTypeId: input.roomTypeId,
      number,
      floor: input.floor,
      features: input.features,
    })))
    .returning({ id: room.id });
  await recomputePhysical(tx, inventoryScope(ctx), [input.roomTypeId]);

  await audit({
    action: 'room.bulk_created',
    entityType: 'room_type',
    entityId: input.roomTypeId,
    after: { numbers, floor: input.floor, features: input.features },
  });
  return { count: created.length, numbers };
}

export async function updateRoom(ctx: TenantContext, tx: DbExecutor, input: UpdateRoomData, audit: Audit) {
  const { id, ...fields } = input;
  const [before] = await tx
    .select({ number: room.number, floor: room.floor, roomTypeId: room.roomTypeId, features: room.features })
    .from(room)
    .where(and(scoped(room, ctx), eq(room.id, id)))
    .for('update');
  if (!before) {
    throw notFound('room');
  }
  if (fields.roomTypeId !== before.roomTypeId) {
    // Unit 2.4 adds: a room with future assignments can't change type.
    await activeRoomType(ctx, tx, fields.roomTypeId);
  }
  await assertNumbersFree(ctx, tx, [fields.number], 'number', id);

  await tx.update(room).set(fields).where(and(scoped(room, ctx), eq(room.id, id)));
  if (fields.roomTypeId !== before.roomTypeId) {
    // The room leaves one type's inventory and joins the other's (inactive rooms count in neither)
    await recomputePhysical(tx, inventoryScope(ctx), [before.roomTypeId, fields.roomTypeId]);
  }

  const changed = (Object.keys(fields) as (keyof typeof fields)[])
    .filter(key => JSON.stringify(before[key]) !== JSON.stringify(fields[key]));
  await audit({
    action: 'room.updated',
    entityType: 'room',
    entityId: id,
    before: Object.fromEntries(changed.map(key => [key, before[key]])),
    after: Object.fromEntries(changed.map(key => [key, fields[key]])),
  });
  return { id, changed };
}

/**
 * Deactivated rooms leave inventory from the business date on; refused if that would oversell a night.
 * Unit 2.4 adds: rejected while the room has future assignments.
 */
export async function setRoomActive(ctx: TenantContext, tx: DbExecutor, input: SetActiveData, audit: Audit) {
  const [current] = await tx
    .select({ roomTypeId: room.roomTypeId, isActive: room.isActive })
    .from(room)
    .where(and(scoped(room, ctx), eq(room.id, input.id)))
    .for('update');
  if (!current) {
    throw notFound('room');
  }
  if (input.active) {
    await activeRoomType(ctx, tx, current.roomTypeId);
    if (!current.isActive) {
      await assertWithinLimits(tx, ctx.orgId, { rooms: 1 });
    }
  }

  await tx.update(room).set({ isActive: input.active }).where(and(scoped(room, ctx), eq(room.id, input.id)));
  await recomputePhysical(tx, inventoryScope(ctx), [current.roomTypeId]);

  await audit({
    action: input.active ? 'room.reactivated' : 'room.deactivated',
    entityType: 'room',
    entityId: input.id,
    after: { isActive: input.active },
  });
  return { id: input.id, active: input.active };
}
