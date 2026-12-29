import type * as z from 'zod';
import type { CreateRatePlanData, SetRatePlanActiveInput, UpdateRatePlanData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, count, eq, ne } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { derivationProblem, toDerivation, toStoredPolicy } from '../model';
import { ratePlan } from '../schema';
import 'server-only';

// Rate plans of the context's property (PRD FR-4.1, ADR-007). A base plan holds prices (Unit 1.4); a
// derived plan follows one active base plan by ± % or ± amount. Derivation is one level deep, which also
// rules out cycles: checked here under row locks, with a trigger as the backstop (migration 0017).
// Plans are never deleted, only deactivated: reservations snapshot them (Unit 2.2).

type Audit = (entry: AuditEntry) => Promise<void>;
type PlanInput = CreateRatePlanData;

const scoped = (ctx: TenantContext) => and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId));

const notFound = () => new DomainError('NOT_FOUND', 'This rate plan does not exist at this property.');

async function assertCodeFree(ctx: TenantContext, tx: DbExecutor, code: string, exceptId?: string) {
  const [taken] = await tx
    .select({ id: ratePlan.id })
    .from(ratePlan)
    .where(and(scoped(ctx), eq(ratePlan.code, code), exceptId ? ne(ratePlan.id, exceptId) : undefined));
  if (taken) {
    throw new DomainError('CONFLICT', 'Another rate plan already uses this code.', { fieldErrors: { code: ['taken'] } });
  }
}

async function hasChildren(ctx: TenantContext, tx: DbExecutor, id: string, onlyActive = false) {
  const [row] = await tx
    .select({ n: count() })
    .from(ratePlan)
    .where(and(scoped(ctx), eq(ratePlan.parentId, id), onlyActive ? eq(ratePlan.isActive, true) : undefined));
  return row!.n > 0;
}

/**
 * The stored columns for the input, after checking the derivation. Locks the parent row, so a concurrent
 * change can't turn it into a derived plan (or deactivate it) between the check and the commit.
 */
async function resolve(ctx: TenantContext, tx: DbExecutor, input: PlanInput, planId?: string) {
  let derivation;
  let cancellationPolicy;
  try {
    derivation = toDerivation(input.pricing, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', `Use at most the decimals of ${ctx.currency}.`, { fieldErrors: { amount: ['decimals'] } });
  }
  try {
    cancellationPolicy = toStoredPolicy(input.cancellationPolicy, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', `Use at most the decimals of ${ctx.currency}.`, { fieldErrors: { feeAmount: ['decimals'] } });
  }

  if (derivation.parentId) {
    const [parent] = await tx
      .select({ id: ratePlan.id, parentId: ratePlan.parentId, isActive: ratePlan.isActive })
      .from(ratePlan)
      .where(and(scoped(ctx), eq(ratePlan.id, derivation.parentId)))
      .for('update');
    const problem = derivationProblem(
      { id: planId, hasChildren: planId ? await hasChildren(ctx, tx, planId) : false },
      parent && { id: parent.id, isBase: parent.parentId === null, isActive: parent.isActive },
    );
    if (problem) {
      const messages = {
        parent_missing: 'The parent plan does not exist at this property.',
        parent_self: 'A plan can\'t derive from itself.',
        parent_derived: 'Derive from a base plan: the chosen plan is itself derived.',
        parent_inactive: 'The parent plan is inactive. Reactivate it first.',
        has_children: 'Other plans derive from this one, so it must stay a base plan.',
      };
      throw new DomainError(problem === 'parent_missing' ? 'NOT_FOUND' : 'CONFLICT', messages[problem], {
        fieldErrors: { [problem === 'has_children' ? 'pricing' : 'parentId']: [problem] },
      });
    }
  }

  if (input.isPrivate && input.bookableOnline) {
    throw new DomainError('VALIDATION_ERROR', 'A negotiated rate isn\'t sold on the website.', { fieldErrors: { bookableOnline: ['private'] } });
  }
  return {
    code: input.code,
    name: input.name,
    mealPlan: input.mealPlan,
    taxInclusive: input.taxInclusive,
    bookableOnline: input.bookableOnline,
    isPrivate: input.isPrivate,
    sort: input.sort,
    cancellationPolicy,
    parentId: derivation.parentId,
    derivation: derivation.kind,
    derivationValue: derivation.kind === 'percent' ? BigInt(derivation.bps) : derivation.kind === 'amount' ? derivation.minor : 0n,
  };
}

type Stored = Awaited<ReturnType<typeof resolve>>;

/** JSON with sorted keys: jsonb comes back with its keys reordered, which isn't a change. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => {
  if (typeof v === 'bigint') {
    return v.toString();
  }
  return v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
    : v;
});

/** Audit snapshot: bigint as a string (audit values are JSON). */
const snapshot = (row: Partial<Stored>) =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? value.toString() : value]));

export async function createRatePlan(ctx: TenantContext, tx: DbExecutor, input: CreateRatePlanData, audit: Audit) {
  await assertCodeFree(ctx, tx, input.code);
  const values = await resolve(ctx, tx, input);

  const [created] = await tx
    .insert(ratePlan)
    .values({ ...values, orgId: ctx.orgId, propertyId: ctx.propertyId })
    .returning({ id: ratePlan.id });

  await audit({ action: 'rate_plan.created', entityType: 'rate_plan', entityId: created!.id, after: snapshot(values) });
  return { id: created!.id };
}

export async function updateRatePlan(ctx: TenantContext, tx: DbExecutor, input: UpdateRatePlanData, audit: Audit) {
  const { id, ...fields } = input;
  const [before] = await tx
    .select({
      code: ratePlan.code,
      name: ratePlan.name,
      mealPlan: ratePlan.mealPlan,
      taxInclusive: ratePlan.taxInclusive,
      bookableOnline: ratePlan.bookableOnline,
      isPrivate: ratePlan.isPrivate,
      sort: ratePlan.sort,
      cancellationPolicy: ratePlan.cancellationPolicy,
      parentId: ratePlan.parentId,
      derivation: ratePlan.derivation,
      derivationValue: ratePlan.derivationValue,
      isActive: ratePlan.isActive,
    })
    .from(ratePlan)
    .where(and(scoped(ctx), eq(ratePlan.id, id)))
    .for('update');
  if (!before) {
    throw notFound();
  }
  await assertCodeFree(ctx, tx, fields.code, id);
  const values = await resolve(ctx, tx, fields, id);

  // Price changes apply to new bookings only: reservations snapshot their nightly amounts (ADR-007)
  await tx.update(ratePlan).set(values).where(and(scoped(ctx), eq(ratePlan.id, id)));
  // A new derivation or parent changes this plan's price on every channel night (Unit 9.3)
  await planChanged(ctx, tx, id);

  const keys = Object.keys(values) as (keyof Stored)[];
  const changed = keys.filter(key => canonical(before[key]) !== canonical(values[key]));
  await audit({
    action: 'rate_plan.updated',
    entityType: 'rate_plan',
    entityId: id,
    before: snapshot(Object.fromEntries(changed.map(key => [key, before[key]]))),
    after: snapshot(Object.fromEntries(changed.map(key => [key, values[key]]))),
  });
  return { id, changed };
}

/**
 * Deactivating a base plan requires its active derived plans to be deactivated first; reactivating a
 * derived plan requires its parent to be active.
 */
/** Marks a plan's whole channel window for the push (Unit 9.3): an activated, retired or re-derived plan. */
function planChanged(ctx: TenantContext, tx: DbExecutor, ratePlanId: string) {
  return emit(tx, 'ari.changed', { propertyId: ctx.propertyId, ratePlanId, from: ctx.businessDate, to: horizonEnd(ctx.businessDate) });
}

export async function setRatePlanActive(ctx: TenantContext, tx: DbExecutor, input: z.infer<typeof SetRatePlanActiveInput>, audit: Audit) {
  const [plan] = await tx
    .select({ id: ratePlan.id, parentId: ratePlan.parentId })
    .from(ratePlan)
    .where(and(scoped(ctx), eq(ratePlan.id, input.id)))
    .for('update');
  if (!plan) {
    throw notFound();
  }
  if (!input.active && await hasChildren(ctx, tx, plan.id, true)) {
    throw new DomainError('CONFLICT', 'Active plans derive from this one. Deactivate them first.', { fieldErrors: { active: ['has_active_children'] } });
  }
  if (input.active && plan.parentId) {
    const [parent] = await tx
      .select({ isActive: ratePlan.isActive })
      .from(ratePlan)
      .where(and(scoped(ctx), eq(ratePlan.id, plan.parentId)))
      .for('update');
    if (!parent?.isActive) {
      throw new DomainError('CONFLICT', 'The parent plan is inactive. Reactivate it first.', { fieldErrors: { active: ['parent_inactive'] } });
    }
  }

  await tx.update(ratePlan).set({ isActive: input.active }).where(and(scoped(ctx), eq(ratePlan.id, plan.id)));
  await planChanged(ctx, tx, plan.id);
  await audit({
    action: input.active ? 'rate_plan.reactivated' : 'rate_plan.deactivated',
    entityType: 'rate_plan',
    entityId: plan.id,
    after: { isActive: input.active },
  });
  return { id: plan.id };
}
