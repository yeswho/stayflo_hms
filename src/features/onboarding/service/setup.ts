import type { SetBaseRateData, SetupStep } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { createRatePlan, setPrices } from '@/features/rates';
import { property, ratePlan, ratePrice, room, roomType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { BASE_PLAN, SETUP_STEPS } from '../model';
import 'server-only';

type Audit = (entry: AuditEntry) => Promise<void>;

export type SetupProgress = { done: Record<SetupStep, boolean>; current: SetupStep | 'done' };

/** The property's first active base plan: the one the wizard prices. */
async function basePlan(ctx: TenantContext, tx: DbExecutor) {
  const [found] = await tx
    .select({ id: ratePlan.id, code: ratePlan.code, taxInclusive: ratePlan.taxInclusive })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true), isNull(ratePlan.parentId)))
    .orderBy(asc(ratePlan.sort), asc(ratePlan.code))
    .limit(1);
  return found ?? null;
}

/**
 * Which steps the property has done, from its data, so the wizard resumes wherever the hotel stopped (also
 * after setting things up on the regular pages): an active room type, an active room, a price on the business
 * date for every active room type on a base plan, and the taxes review (`property.onboarded_at`).
 */
export async function setupProgress(ctx: TenantContext, tx: DbExecutor): Promise<SetupProgress> {
  const [types] = await tx.select({ n: count() }).from(roomType).where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)));
  const [rooms] = await tx.select({ n: count() }).from(room).where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)));
  const plan = await basePlan(ctx, tx);
  let priced = false;
  if (plan && (types?.n ?? 0) > 0) {
    const [unpriced] = await tx
      .select({ n: count() })
      .from(roomType)
      .where(and(
        eq(roomType.orgId, ctx.orgId),
        eq(roomType.propertyId, ctx.propertyId),
        eq(roomType.isActive, true),
        sql`not exists (select 1 from ${ratePrice} where ${ratePrice.ratePlanId} = ${plan.id} and ${ratePrice.roomTypeId} = ${roomType.id} and ${ratePrice.stayDate} = ${ctx.businessDate})`,
      ));
    priced = (unpriced?.n ?? 0) === 0;
  }
  const [own] = await tx.select({ onboardedAt: property.onboardedAt }).from(property).where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));

  const done: Record<SetupStep, boolean> = {
    property: true,
    room_types: (types?.n ?? 0) > 0,
    rooms: (rooms?.n ?? 0) > 0,
    base_rate: priced,
    taxes: own?.onboardedAt != null,
  };
  return { done, current: SETUP_STEPS.find(step => !done[step]) ?? 'done' };
}

/** The base rate step (see SetBaseRateInput): creates `BAR` if the property has no base plan, then prices it. */
export async function setBaseRate(ctx: TenantContext, tx: DbExecutor, input: SetBaseRateData, audit: Audit) {
  const plan = await basePlan(ctx, tx) ?? await createRatePlan(ctx, tx, {
    code: BASE_PLAN.code,
    name: BASE_PLAN.name,
    mealPlan: 'EP',
    taxInclusive: input.taxInclusive,
    // Off until the hotel chooses what its website sells (Rates → edit plan)
    bookableOnline: false,
    isPrivate: false,
    pricing: { kind: 'base' },
    cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } },
    sort: 0,
  }, audit);
  const range = { from: ctx.businessDate, to: horizonEnd(ctx.businessDate), weekdays: [0, 1, 2, 3, 4, 5, 6] };
  for (const price of input.prices) {
    await setPrices(ctx, tx, { ratePlanId: plan.id, roomTypeIds: [price.roomTypeId], ...range, change: { mode: 'set', amount: price.amount, extraAdult: '', extraChild: '' } }, audit);
  }
  return { ratePlanId: plan.id, from: range.from, to: range.to };
}

/** The taxes review, the last step: refused until the steps before it are done. */
export async function completeSetup(ctx: TenantContext, tx: DbExecutor, audit: Audit) {
  const progress = await setupProgress(ctx, tx);
  const missing = SETUP_STEPS.filter(step => step !== 'taxes' && !progress.done[step]);
  if (missing.length > 0) {
    throw new DomainError('CONFLICT', 'Finish the earlier setup steps first.', { fieldErrors: { steps: missing } });
  }
  if (progress.done.taxes) {
    throw new DomainError('CONFLICT', 'This property is set up already.', { fieldErrors: { steps: ['done'] } });
  }
  await tx.update(property).set({ onboardedAt: sql`now()` }).where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));
  await audit({ action: 'property.setup_completed', entityType: 'property', entityId: ctx.propertyId, after: { steps: SETUP_STEPS } });
  return { propertyId: ctx.propertyId };
}
