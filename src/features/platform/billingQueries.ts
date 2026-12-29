import type { BillingView, PlanView } from './billingModel';
import type { OrgContext } from '@/server/tenant';
import { and, asc, eq } from 'drizzle-orm';
import { stripeBilling } from '@/libs/BillingEnv';
import { organization, plan, planPrice, property, subscription } from '@/models/Schema';
import { withAnonymous, withTenant } from '@/server/db';
import { planUsage } from '@/server/planLimits';
import { AppConfig } from '@/utils/AppConfig';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { BILLING_TIME_ZONE } from './billingModel';
import { billingProvider } from './service/billing';
import { billingCurrency, subscribedOnStripe } from './service/stripeBilling';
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
    // Abroad (Unit 12.4): prices in the group's billing currency, and Stripe when StayFlo's account is set up
    const currency = await billingCurrency(tx, ctx.orgId);
    const prices = currency ? await tx.select().from(planPrice).where(eq(planPrice.currency, currency)) : [];
    const priced = plans.flatMap((p) => {
      if (!currency) {
        return [{ ...p, priceMinor: p.priceMinor, currency: p.currency }];
      }
      const local = prices.find(x => x.planCode === p.code);
      return local ? [{ ...p, priceMinor: local.priceMinor, currency }] : [];
    });
    const stripe = currency !== null && stripeBilling() !== null;

    return {
      orgName: org?.name ?? ctx.orgId,
      fiscalCalendar: first?.fiscalCalendar ?? 'nepal',
      today: dateInTimeZone(now, BILLING_TIME_ZONE),
      subscription: sub ? { planCode: sub.planCode, status: sub.status, periodEnd: dateInTimeZone(sub.periodEnd, BILLING_TIME_ZONE), provider: sub.provider } : null,
      usage: { properties: usage.properties, rooms: usage.rooms },
      plans: priced.map(p => ({ code: p.code, name: p.name, maxProperties: p.maxProperties, maxRooms: p.maxRooms, priceMinor: String(p.priceMinor), currency: p.currency })),
      upgrade: stripe ? { kind: 'stripe', subscribed: subscribedOnStripe(sub ?? null), email: AppConfig.email.support } : billingProvider('manual').upgradePath(),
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
