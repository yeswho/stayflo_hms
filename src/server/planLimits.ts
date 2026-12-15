import type { DbExecutor } from './tx';
import { and, count, eq, sql } from 'drizzle-orm';
import { plan, property, room, subscription } from '@/models/Schema';
import { DomainError } from './errors';
import 'server-only';

// Plan limits (FR-16.1, ADR-016): active properties, and active rooms of active properties, across the group.
// Services call these before anything that adds one: creating or reactivating a property (with its rooms) or
// a room, bulk-adding rooms, and room imports (through createRoom). A group without a subscription has none.

export type PlanLimit = 'properties' | 'rooms';

export type PlanUsage = {
  planCode: string | null;
  properties: { used: number; max: number | null };
  rooms: { used: number; max: number | null };
};

/** What the group uses against its plan's limits, read in the caller's transaction. */
export async function planUsage(tx: DbExecutor, orgId: string): Promise<PlanUsage> {
  const [limits] = await tx
    .select({ planCode: plan.code, maxProperties: plan.maxProperties, maxRooms: plan.maxRooms })
    .from(subscription)
    .innerJoin(plan, eq(plan.code, subscription.planCode))
    .where(eq(subscription.orgId, orgId));
  const [properties] = await tx.select({ n: count() }).from(property).where(and(eq(property.orgId, orgId), eq(property.isActive, true)));
  const [rooms] = await tx
    .select({ n: count() })
    .from(room)
    .innerJoin(property, and(eq(property.orgId, room.orgId), eq(property.id, room.propertyId)))
    .where(and(eq(room.orgId, orgId), eq(room.isActive, true), eq(property.isActive, true)));
  return {
    planCode: limits?.planCode ?? null,
    properties: { used: properties?.n ?? 0, max: limits?.maxProperties ?? null },
    rooms: { used: rooms?.n ?? 0, max: limits?.maxRooms ?? null },
  };
}

/**
 * Refuses with `PLAN_LIMIT` when adding `add` would take the group over its plan. Takes a transaction-scoped
 * advisory lock per group first, so two creations at once can't both fit under the last free slot.
 */
export async function assertWithinLimits(tx: DbExecutor, orgId: string, add: Partial<Record<PlanLimit, number>>) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`plan_limits:${orgId}`}))`);
  const usage = await planUsage(tx, orgId);
  const over = (['properties', 'rooms'] as const).filter((limit) => {
    const { used, max } = usage[limit];
    return (add[limit] ?? 0) > 0 && max !== null && used + add[limit]! > max;
  });
  if (over.length > 0) {
    const limit = over[0]!;
    throw new DomainError(
      'PLAN_LIMIT',
      `Your plan allows ${usage[limit].max} active ${limit}; this would make ${usage[limit].used + add[limit]!}.`,
      { fieldErrors: { plan: over } },
    );
  }
}

/** Reactivating a property brings it, and its active rooms, back into the group's count. */
export async function assertCanReactivateProperty(tx: DbExecutor, orgId: string, propertyId: string) {
  const [rooms] = await tx
    .select({ n: count() })
    .from(room)
    .where(and(eq(room.orgId, orgId), eq(room.propertyId, propertyId), eq(room.isActive, true)));
  await assertWithinLimits(tx, orgId, { properties: 1, rooms: rooms?.n ?? 0 });
}
