import type { MealStatus, MoveMealData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { eventMeal } from '../schema';
import { lockEvent } from './events';
import 'server-only';

// The kitchen's catering side (Unit 14.4, FR-27.4): a meal of a confirmed event moves pending → preparing →
// ready → served, one step at a time, with the plates served at the end. Nothing posts: the meal is billed
// when the event closes, on the plates served (FR-27.3). A move doesn't change the event's version, so the
// front desk's open form still saves; the save keeps the kitchen's progress (`mealsOf`).

type Audit = (entry: AuditEntry) => Promise<void>;

const FROM: Record<MoveMealData['to'], MealStatus> = { preparing: 'pending', ready: 'preparing', served: 'ready' };

export async function moveMeal(ctx: TenantContext, tx: DbExecutor, input: MoveMealData, audit: Audit) {
  const where = and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.propertyId, ctx.propertyId), eq(eventMeal.id, input.id));
  const [found] = await tx.select({ eventId: eventMeal.eventId }).from(eventMeal).where(where);
  if (!found) {
    throw new DomainError('NOT_FOUND', 'This meal is no longer on the event.', { fieldErrors: { id: ['not_found'] } });
  }
  // Lock order: the event, then its rows (as a save and a close take them)
  const ev = await lockEvent(tx, ctx, found.eventId);
  const [meal] = await tx.select().from(eventMeal).where(where).for('update');
  if (!meal) {
    throw new DomainError('NOT_FOUND', 'This meal is no longer on the event.', { fieldErrors: { id: ['not_found'] } });
  }
  if (ev.status !== 'confirmed') {
    throw new DomainError('CONFLICT', 'Only a confirmed event\'s meals are cooked.', { fieldErrors: { status: [ev.status] } });
  }
  if (meal.status !== FROM[input.to]) {
    throw new DomainError('CONFLICT', 'This meal has moved on already.', { fieldErrors: { status: [meal.status] } });
  }
  const now = new Date();
  const changes = input.to === 'preparing'
    ? { status: 'preparing' as const, preparingAt: now }
    : input.to === 'ready'
      ? { status: 'ready' as const, readyAt: now }
      : { status: 'served' as const, servedAt: now, servedBy: ctx.userId, servedPlates: input.served };
  await tx.update(eventMeal).set(changes).where(eq(eventMeal.id, meal.id));
  await audit({
    action: 'event.meal.move',
    entityType: 'event_meal',
    entityId: meal.id,
    before: { status: meal.status },
    after: { eventId: ev.id, status: input.to, ...(input.to === 'served' && { servedPlates: input.served }) },
  });
  return { id: meal.id, status: input.to };
}
