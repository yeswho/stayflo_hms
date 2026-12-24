import type { BillingView, PlanView } from './billingModel';
import type { OrgContext } from '@/server/tenant';
import { and, asc, eq } from 'drizzle-orm';
import { organization, plan, property, subscription } from '@/models/Schema';
import { withAnonymous, withTenant } from '@/server/db';
import { planUsage } from '@/server/planLimits';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { BILLING_TIME_ZONE } from './billingModel';
import { billingProvider } from './service/billing';
import 'server-only';

// Read for the tenant billing page (FR-16.3). A tenant transaction: RLS shows the group only its own
// subscription; the plan catalogue is readable by every group.

export async function getBilling(ctx: OrgContext, now: Date = new Date()): Promise<BillingView> {
  return withTenant(ctx, async (tx) => {
    const [org] = await tx.select({ name: organization.name }).from(organization).where(eq(organization.id, ctx.orgId));
    const [sub] = await tx
      .select({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd, provider: subscription.provider })
      .from(subscription)
      .where(eq(subscription.orgId, ctx.orgId));
    const plans = await tx.select().from(plan).orderBy(asc(plan.sort), asc(plan.code));
    const [first] = await tx
      .select({ fiscalCalendar: property.fiscalCalendar })
      .from(property)
      .where(and(eq(property.orgId, ctx.orgId), eq(property.isActive, true)))
      .orderBy(asc(property.createdAt))
      .limit(1);
    const usage = await planUsage(tx, ctx.orgId);

    return {
      orgName: org?.name ?? ctx.orgId,
      fiscalCalendar: first?.fiscalCalendar ?? 'nepal',
      today: dateInTimeZone(now, BILLING_TIME_ZONE),
      subscription: sub ? { planCode: sub.planCode, status: sub.status, periodEnd: dateInTimeZone(sub.periodEnd, BILLING_TIME_ZONE) } : null,
      usage: { properties: usage.properties, rooms: usage.rooms },
      plans: plans.map(p => ({ code: p.code, name: p.name, maxProperties: p.maxProperties, maxRooms: p.maxRooms, priceMinor: String(p.priceMinor), currency: p.currency })),
      upgrade: billingProvider(sub?.provider ?? 'manual').upgradePath(),
    };
  });
}

/** Every group's free trial (migration 0081): how long, and on which plan. */
export const TRIAL = { days: 30, planCode: 'professional' } as const;

/**
 * The plan catalogue for the public home page (FR-19.1, Unit 7.5), read as `stayflo_app` with no tenant:
 * `plan` has no RLS and is granted to it. An empty list when the database can't be reached (a build
 * without one), so the page falls back to "ask us" instead of failing.
 */
export async function getPublicPlans(): Promise<PlanView[]> {
  try {
    const plans = await withAnonymous(tx => tx.select().from(plan).orderBy(asc(plan.sort), asc(plan.code)));
    return plans.map(p => ({ code: p.code, name: p.name, maxProperties: p.maxProperties, maxRooms: p.maxRooms, priceMinor: String(p.priceMinor), currency: p.currency }));
  } catch {
    return [];
  }
}
