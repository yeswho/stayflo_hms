import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { eq, sql } from 'drizzle-orm';
import { organization, plan, subscription } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { planUsage } from '@/server/planLimits';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { BILLING_TIME_ZONE } from '../billingModel';
import 'server-only';

// A superadmin's changes to a group's subscription (FR-16.2, FR-17.2, Unit 7.3). Billing state only: limits
// are checked when something is added (src/server/planLimits.ts), and suspension is the organization's own
// status (§8.4), so nothing here blocks the group by itself.

type Audit = (entry: AuditEntry) => Promise<void>;
type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'cancelled';

/** The last moment of a Nepal calendar date, as stored in `current_period_end`. */
const endOfNepalDay = (date: string) => sql`((${date}::date + time '23:59:59') at time zone ${BILLING_TIME_ZONE})`;

async function lockLiveOrg(tx: DbExecutor, id: string) {
  const [org] = await tx.select({ id: organization.id, status: organization.status }).from(organization).where(eq(organization.id, id)).for('update');
  if (!org) {
    throw new DomainError('NOT_FOUND', 'This organization does not exist.', { fieldErrors: { id: ['not_found'] } });
  }
  if (org.status === 'deleted') {
    throw new DomainError('CONFLICT', 'This organization was deleted.', { fieldErrors: { id: ['deleted'] } });
  }
  return org;
}

async function lockSubscription(tx: DbExecutor, orgId: string) {
  const [row] = await tx
    .select({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd })
    .from(subscription)
    .where(eq(subscription.orgId, orgId))
    .for('update');
  return row ?? null;
}

const view = (row: { planCode: string; status: SubscriptionStatus; periodEnd: Date }) =>
  ({ planCode: row.planCode, status: row.status, periodEnd: dateInTimeZone(row.periodEnd, BILLING_TIME_ZONE) });

/**
 * Sets plan, status and period end in one change. A trial or active period can't end before today. Moving to
 * a plan smaller than what the group already uses is allowed (the hotels keep working; they just can't add
 * more), and the result names the limits now exceeded so the admin sees it.
 */
export async function changeSubscription(
  tx: DbExecutor,
  input: { id: string; planCode: string; status: SubscriptionStatus; periodEnd: string },
  audit: Audit,
  now: Date = new Date(),
) {
  await lockLiveOrg(tx, input.id);
  const [chosen] = await tx.select({ code: plan.code }).from(plan).where(eq(plan.code, input.planCode));
  if (!chosen) {
    throw new DomainError('VALIDATION_ERROR', 'This plan does not exist.', { fieldErrors: { planCode: ['unknown'] } });
  }
  const today = dateInTimeZone(now, BILLING_TIME_ZONE);
  if ((input.status === 'trialing' || input.status === 'active') && input.periodEnd < today) {
    throw new DomainError('VALIDATION_ERROR', 'A trial or active period cannot end in the past.', { fieldErrors: { periodEnd: ['past'] } });
  }

  const before = await lockSubscription(tx, input.id);
  const values = { planCode: input.planCode, status: input.status, currentPeriodEnd: endOfNepalDay(input.periodEnd) };
  const [saved] = before
    ? await tx.update(subscription).set(values).where(eq(subscription.orgId, input.id)).returning({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd })
    : await tx.insert(subscription).values({ orgId: input.id, ...values }).returning({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd });
  const after = view(saved!);

  await audit({
    action: 'tenant.change_subscription',
    entityType: 'organization',
    entityId: input.id,
    before: before ? view(before) : null,
    after,
  });

  const usage = await planUsage(tx, input.id);
  const overLimits = (['properties', 'rooms'] as const).filter(limit => usage[limit].max !== null && usage[limit].used > usage[limit].max!);
  return { ...after, overLimits };
}

/**
 * Adds days to a trial: from its current end, or from now when it has already ended. Only a trialing
 * subscription can be extended; anything else is a plan change.
 */
export async function extendTrial(tx: DbExecutor, input: { id: string; days: number }, audit: Audit) {
  await lockLiveOrg(tx, input.id);
  const before = await lockSubscription(tx, input.id);
  if (!before || before.status !== 'trialing') {
    throw new DomainError('CONFLICT', 'Only a trial can be extended.', { fieldErrors: { status: [before?.status ?? 'none'] } });
  }
  const [saved] = await tx
    .update(subscription)
    .set({ currentPeriodEnd: sql`greatest(${subscription.currentPeriodEnd}, now()) + make_interval(days => ${input.days})` })
    .where(eq(subscription.orgId, input.id))
    .returning({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd });
  const after = view(saved!);
  await audit({
    action: 'tenant.extend_trial',
    entityType: 'organization',
    entityId: input.id,
    before: view(before),
    after: { ...after, days: input.days },
  });
  return after;
}
