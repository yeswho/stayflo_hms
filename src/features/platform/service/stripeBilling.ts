import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext } from '@/server/tenant';
import { and, asc, eq } from 'drizzle-orm';
import { organization, plan, planPrice, property, subscription } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError } from '@/server/errors';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { marketOf } from '@/utils/markets';
import { STRIPE_API, STRIPE_VERSION, stripeForm, verifyStripeSignature } from '@/utils/stripe';
import { BILLING_TIME_ZONE } from '../billingModel';
import 'server-only';

// StayFlo's subscriptions through StayFlo's own Stripe account (Unit 12.4, FR-24.4, ADR-040), for groups
// outside Nepal: India pays in INR, everywhere else in USD, at the prices in `plan_price`. Nepali groups
// stay on manual NPR invoicing (ADR-016). The owner picks a plan and pays on Stripe Checkout; card changes
// and cancelling happen in Stripe's customer portal. Stripe's subscription, fetched with StayFlo's key, is
// the only thing that changes the group's plan, status or period: a webhook only says which one to fetch.

export type Http = (url: string, init: RequestInit) => Promise<Response>;
export type StripeBillingConfig = { secretKey: string; webhookSecret: string };
type Audit = (entry: AuditEntry) => Promise<void>;
type Status = 'trialing' | 'active' | 'past_due' | 'cancelled';

const TIMEOUT_MS = 15_000;
/** A trial that ends sooner than this isn't carried into Stripe (Stripe asks for at least 48 hours). */
const MIN_TRIAL_MS = 48 * 60 * 60_000;
const ORG = /^org_\w{1,60}$/;
const SUBSCRIPTION = /^sub_\w{1,250}$/;

/** Stripe's statuses on ours. `incomplete` (the first payment not made yet) changes nothing. */
const STATUSES: Record<string, Status> = {
  trialing: 'trialing',
  active: 'active',
  past_due: 'past_due',
  unpaid: 'past_due',
  paused: 'past_due',
  canceled: 'cancelled',
};

/** The events that can change a subscription; each names one to fetch. */
const EVENTS = new Set([
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.paid',
  'invoice.payment_failed',
]);

async function stripe(http: Http, config: StripeBillingConfig, method: 'GET' | 'POST', path: string, form?: URLSearchParams) {
  let response: Response;
  try {
    response = await http(`${STRIPE_API}${path}`, {
      method,
      headers: {
        'Authorization': `Bearer ${config.secretKey}`,
        'Stripe-Version': STRIPE_VERSION,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: form?.toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new DomainError('CONFLICT', 'Stripe is not answering.', { fieldErrors: { provider: ['unavailable'] } });
  }
  const data = await response.json().catch(() => null) as Record<string, any> | null;
  if (!response.ok || !data) {
    throw new DomainError('CONFLICT', `Stripe refused the request (${response.status}).`, { fieldErrors: { provider: [response.status === 401 ? 'unauthorized' : 'rejected'] } });
  }
  return data;
}

/**
 * What a group is billed in through Stripe: by the market of its first active property (the one the
 * billing page already reads the calendar from). Null: a Nepali group, billed by hand in NPR.
 */
export async function billingCurrency(tx: DbExecutor, orgId: string): Promise<'INR' | 'USD' | null> {
  const [first] = await tx
    .select({ country: property.country })
    .from(property)
    .where(and(eq(property.orgId, orgId), eq(property.isActive, true)))
    .orderBy(asc(property.createdAt))
    .limit(1);
  const market = marketOf(first?.country);
  return market === 'NP' ? null : market === 'IN' ? 'INR' : 'USD';
}

async function currentSubscription(tx: DbExecutor, orgId: string) {
  const [row] = await tx
    .select({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd, provider: subscription.provider, providerRef: subscription.providerRef, providerCustomer: subscription.providerCustomer, currency: subscription.currency })
    .from(subscription)
    .where(eq(subscription.orgId, orgId));
  return row ?? null;
}

/** Whether the group already pays through Stripe: it changes card or plan in the portal, not a new checkout. */
export const subscribedOnStripe = (row: { provider: string; status: Status } | null) => row?.provider === 'stripe' && row.status !== 'cancelled';

/**
 * A Stripe Checkout page for a monthly subscription to `planCode`, in the group's billing currency. A
 * trial still running carries over, so subscribing early never cuts it short. Nothing changes here: the
 * subscription arrives through the webhook once paid.
 */
export async function startCheckout(
  ctx: OrgContext,
  tx: DbExecutor,
  input: { planCode: string },
  audit: Audit,
  deps: { config: StripeBillingConfig | null; origin: string; locale: string; http?: Http; now?: Date },
): Promise<{ url: string }> {
  if (!deps.config) {
    throw new DomainError('CONFLICT', 'Online billing isn\'t set up.', { fieldErrors: { planCode: ['not_configured'] } });
  }
  const currency = await billingCurrency(tx, ctx.orgId);
  if (!currency) {
    throw new DomainError('VALIDATION_ERROR', 'Groups in Nepal are invoiced by StayFlo.', { fieldErrors: { planCode: ['manual_market'] } });
  }
  const [chosen] = await tx
    .select({ code: plan.code, name: plan.name, priceMinor: planPrice.priceMinor })
    .from(plan)
    .innerJoin(planPrice, and(eq(planPrice.planCode, plan.code), eq(planPrice.currency, currency)))
    .where(eq(plan.code, input.planCode));
  if (!chosen) {
    throw new DomainError('VALIDATION_ERROR', 'This plan has no price in the group\'s currency.', { fieldErrors: { planCode: ['unknown'] } });
  }
  const current = await currentSubscription(tx, ctx.orgId);
  if (subscribedOnStripe(current)) {
    throw new DomainError('CONFLICT', 'This group already pays through Stripe.', { fieldErrors: { planCode: ['subscribed'] } });
  }
  const now = deps.now ?? new Date();
  const trialEnd = current?.status === 'trialing' && current.periodEnd.getTime() - now.getTime() > MIN_TRIAL_MS
    ? Math.floor(current.periodEnd.getTime() / 1000)
    : null;
  const back = (outcome: string) => `${deps.origin}/${deps.locale}/dashboard/billing?checkout=${outcome}`;
  const metadata = { org_id: ctx.orgId, plan_code: chosen.code };

  const session = await stripe(deps.http ?? fetch, deps.config, 'POST', '/v1/checkout/sessions', stripeForm({
    mode: 'subscription',
    client_reference_id: ctx.orgId,
    // A group that subscribed before keeps its Stripe customer (and its saved card)
    customer: current?.providerCustomer ?? null,
    success_url: back('success'),
    cancel_url: back('cancelled'),
    locale: deps.locale === 'ne' ? 'auto' : deps.locale,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: currency.toLowerCase(),
        unit_amount: chosen.priceMinor,
        recurring: { interval: 'month' },
        product_data: { name: `StayFlo ${chosen.name}` },
      },
    }],
    metadata,
    subscription_data: { metadata, trial_end: trialEnd },
  }));
  if (typeof session.url !== 'string' || !session.url.startsWith('https://')) {
    throw new DomainError('CONFLICT', 'Stripe gave no checkout page.', { fieldErrors: { provider: ['rejected'] } });
  }

  await audit({
    action: 'billing.checkout',
    entityType: 'organization',
    entityId: ctx.orgId,
    after: { planCode: chosen.code, currency, priceMinor: String(chosen.priceMinor), trialEnd: trialEnd === null ? null : new Date(trialEnd * 1000).toISOString() },
  });
  return { url: session.url };
}

/** Stripe's customer portal for a group billed through Stripe: change card, see invoices, cancel. */
export async function openPortal(
  ctx: OrgContext,
  tx: DbExecutor,
  audit: Audit,
  deps: { config: StripeBillingConfig | null; origin: string; locale: string; http?: Http },
): Promise<{ url: string }> {
  if (!deps.config) {
    throw new DomainError('CONFLICT', 'Online billing isn\'t set up.', { fieldErrors: { provider: ['not_configured'] } });
  }
  const current = await currentSubscription(tx, ctx.orgId);
  if (!current?.providerCustomer) {
    throw new DomainError('CONFLICT', 'This group has no Stripe billing yet.', { fieldErrors: { provider: ['no_customer'] } });
  }
  const session = await stripe(deps.http ?? fetch, deps.config, 'POST', '/v1/billing_portal/sessions', stripeForm({
    customer: current.providerCustomer,
    return_url: `${deps.origin}/${deps.locale}/dashboard/billing`,
  }));
  if (typeof session.url !== 'string' || !session.url.startsWith('https://')) {
    throw new DomainError('CONFLICT', 'Stripe gave no portal page.', { fieldErrors: { provider: ['rejected'] } });
  }
  await audit({ action: 'billing.portal', entityType: 'organization', entityId: ctx.orgId });
  return { url: session.url };
}

/**
 * A billing webhook: the signature must verify over the raw body under StayFlo's endpoint secret. Returns the
 * subscription it names, fetched from Stripe (the event's own copy is never used), or why there is nothing to do.
 */
export async function readBillingEvent(
  config: StripeBillingConfig,
  signature: string | null,
  body: string,
  deps: { http?: Http; now?: Date } = {},
): Promise<{ outcome: 'invalid_signature' } | { outcome: 'ignored' } | { outcome: 'subscription'; subscription: Record<string, any> }> {
  if (!verifyStripeSignature(config.webhookSecret, signature, body, deps.now)) {
    return { outcome: 'invalid_signature' };
  }
  let event: { type?: unknown; data?: { object?: Record<string, any> } };
  try {
    event = JSON.parse(body);
  } catch {
    return { outcome: 'ignored' };
  }
  const object = event.data?.object;
  if (typeof event.type !== 'string' || !EVENTS.has(event.type) || !object) {
    return { outcome: 'ignored' };
  }
  const id = event.type.startsWith('customer.subscription.') ? object.id : object.subscription;
  if (typeof id !== 'string' || !SUBSCRIPTION.test(id)) {
    return { outcome: 'ignored' };
  }
  return { outcome: 'subscription', subscription: await stripe(deps.http ?? fetch, config, 'GET', `/v1/subscriptions/${id}`) };
}

/**
 * Brings the group's subscription in line with Stripe's (in a system transaction: the webhook has no user).
 * The group and plan come from the metadata we set at checkout. Repeats change nothing; an event for an
 * older Stripe subscription doesn't overwrite a newer one; an audit row only when something changed.
 */
export async function syncStripeSubscription(tx: DbExecutor, remote: Record<string, any>) {
  const orgId = remote.metadata?.org_id;
  const planCode = remote.metadata?.plan_code;
  const status = STATUSES[String(remote.status)];
  const periodEnd = Number(remote.items?.data?.[0]?.current_period_end ?? remote.current_period_end);
  const currency = String(remote.currency ?? '').toUpperCase();
  const customer = typeof remote.customer === 'string' ? remote.customer : remote.customer?.id;
  if (typeof orgId !== 'string' || !ORG.test(orgId) || typeof planCode !== 'string' || !SUBSCRIPTION.test(String(remote.id))) {
    return { outcome: 'not_ours' as const };
  }
  if (!status || !Number.isSafeInteger(periodEnd) || !/^[A-Z]{3}$/.test(currency) || typeof customer !== 'string') {
    return { outcome: 'incomplete' as const };
  }
  const [org] = await tx.select({ status: organization.status }).from(organization).where(eq(organization.id, orgId)).for('update');
  const [known] = await tx.select({ code: plan.code }).from(plan).where(eq(plan.code, planCode));
  if (!org || org.status === 'deleted' || !known) {
    return { outcome: 'not_ours' as const };
  }
  const [before] = await tx
    .select({ planCode: subscription.planCode, status: subscription.status, periodEnd: subscription.currentPeriodEnd, provider: subscription.provider, providerRef: subscription.providerRef, providerCustomer: subscription.providerCustomer, currency: subscription.currency })
    .from(subscription)
    .where(eq(subscription.orgId, orgId))
    .for('update');
  if (before && before.provider === 'stripe' && before.providerRef !== remote.id && before.status !== 'cancelled') {
    return { outcome: 'stale' as const };
  }

  const values = { planCode, status, currentPeriodEnd: new Date(periodEnd * 1000), provider: 'stripe' as const, providerRef: String(remote.id), providerCustomer: customer, currency };
  const view = (row: typeof values | NonNullable<typeof before>) => ({
    planCode: row.planCode,
    status: row.status,
    periodEnd: dateInTimeZone('currentPeriodEnd' in row ? row.currentPeriodEnd : row.periodEnd, BILLING_TIME_ZONE),
    provider: row.provider,
    providerRef: row.providerRef,
    currency: row.currency,
  });
  const after = view(values);
  if (before && JSON.stringify(view(before)) === JSON.stringify(after) && before.providerCustomer === customer) {
    return { outcome: 'unchanged' as const };
  }
  if (before) {
    await tx.update(subscription).set(values).where(eq(subscription.orgId, orgId));
  } else {
    await tx.insert(subscription).values({ orgId, ...values });
  }
  await recordSystemAudit(tx, { orgId, propertyId: null }, {
    action: 'billing.stripe_sync',
    entityType: 'organization',
    entityId: orgId,
    before: before ? view(before) : null,
    after,
  });
  return { outcome: 'synced' as const, orgId, status };
}
