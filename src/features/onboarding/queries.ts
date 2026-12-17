import type { SetupProgress } from './service/setup';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { property, ratePlan, ratePrice } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { ORG_ROLE } from '@/server/rbac';
import { setupProgress } from './service/setup';
import 'server-only';

/** The property an org admin was last setting up (the newest active one not onboarded), or null. */
export async function pendingSetupSlug(ctx: OrgContext): Promise<string | null> {
  if (ctx.orgRole !== ORG_ROLE.ADMIN) {
    return null;
  }
  const [row] = await withTenant(ctx, tx => tx
    .select({ slug: property.slug })
    .from(property)
    .where(and(eq(property.orgId, ctx.orgId), eq(property.isActive, true), isNull(property.onboardedAt)))
    .orderBy(desc(property.createdAt))
    .limit(1));
  return row?.slug ?? null;
}

export type SetupView = SetupProgress & {
  /** The base plan and its price for each room type on the business date (minor units as strings). */
  baseRate: { code: string; taxInclusive: boolean; prices: Record<string, string> } | null;
};

export function getSetup(ctx: TenantContext): Promise<SetupView> {
  return withTenant(ctx, async (tx) => {
    const progress = await setupProgress(ctx, tx);
    const [plan] = await tx
      .select({ id: ratePlan.id, code: ratePlan.code, taxInclusive: ratePlan.taxInclusive })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true), isNull(ratePlan.parentId)))
      .orderBy(ratePlan.sort, ratePlan.code)
      .limit(1);
    if (!plan) {
      return { ...progress, baseRate: null };
    }
    const prices = await tx
      .select({ roomTypeId: ratePrice.roomTypeId, amount: ratePrice.amountMinor })
      .from(ratePrice)
      .where(and(eq(ratePrice.ratePlanId, plan.id), eq(ratePrice.stayDate, ctx.businessDate)));
    return {
      ...progress,
      baseRate: { code: plan.code, taxInclusive: plan.taxInclusive, prices: Object.fromEntries(prices.map(p => [p.roomTypeId, String(p.amount)])) },
    };
  });
}

/** The property home's banner: the next setup step while the property isn't set up, else null. */
export function pendingSetupStep(ctx: TenantContext) {
  return withTenant(ctx, async (tx) => {
    const [own] = await tx.select({ onboardedAt: property.onboardedAt }).from(property).where(and(eq(property.orgId, ctx.orgId), eq(property.id, ctx.propertyId)));
    if (!own || own.onboardedAt) {
      return null;
    }
    const { current } = await setupProgress(ctx, tx);
    return current === 'done' ? null : current;
  });
}
