import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as billingHook } from '@/app/api/webhooks/stripe-billing/route';
import { openBillingPortal, startBillingCheckout } from '@/features/platform/billingActions';
import { getBilling } from '@/features/platform/billingQueries';
import { auditLog, organization, orgMember, property, subscription } from '@/models/Schema';
import { requireOrgContext } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { signStripeBody } from '@/utils/stripe';

// StayFlo's own subscriptions through Stripe (Unit 12.4, FR-24.4, ADR-040): the currency by market (India
// INR, elsewhere USD, Nepal manual NPR), Checkout and the portal against a fake Stripe behind fetch, and the
// signed webhook bringing the group's subscription in line with Stripe's, once, however often it arrives.

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'host': 'app.stayflo.test', 'x-forwarded-proto': 'https' }) }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en' }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const KEY = 'sk_test_StayFloBilling000';
const HOOK = 'whsec_stayflo_billing_0000';
const GROUPS = { org_goa: 'IN', org_lisbon: 'PT', org_pokhara: 'NP' } as const;
type Org = keyof typeof GROUPS;
type Result = { ok: boolean; data?: any; error?: any };
const DAY = 86_400_000;

describe('StayFlo billing through Stripe (Unit 12.4)', () => {
  const db = () => h.testDb!.db;
  const as = (orgId: Org, userId = 'user_owner', orgRole = 'org:admin') => {
    h.session = { userId, orgId, orgRole };
  };
  const call = (fn: unknown, input: object) => (fn as (c: object) => Promise<Result>)({ input, idempotencyKey: crypto.randomUUID() });
  const billing = async (orgId: Org) => {
    as(orgId);
    return getBilling(await requireOrgContext());
  };
  const subOf = async (orgId: Org) => (await db().select().from(subscription).where(eq(subscription.orgId, orgId)))[0]!;

  /** A fake Stripe: what was asked, and the subscriptions it would return. */
  const fake = {
    sent: [] as Array<{ path: string; auth: string; form: URLSearchParams }>,
    subscriptions: new Map<string, Record<string, unknown>>(),
  };
  const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const target = new URL(String(url));
    const form = new URLSearchParams(String(init?.body ?? ''));
    fake.sent.push({ path: target.pathname, auth: String((init?.headers as Record<string, string>).Authorization), form });
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (target.pathname === '/v1/checkout/sessions') {
      return json(200, { id: 'cs_sub_1', url: 'https://checkout.stripe.com/c/pay/cs_sub_1' });
    }
    if (target.pathname === '/v1/billing_portal/sessions') {
      return json(200, { id: 'bps_1', url: 'https://billing.stripe.com/p/session/bps_1' });
    }
    const sub = /^\/v1\/subscriptions\/(\w+)$/.exec(target.pathname);
    if (sub) {
      const found = fake.subscriptions.get(sub[1]!);
      return found ? json(200, found) : json(404, { error: { code: 'resource_missing' } });
    }
    return json(404, {});
  });
  const remote = (id: string, orgId: Org, extra: Record<string, unknown> = {}) => {
    const periodEnd = Math.floor((Date.now() + 30 * DAY) / 1000);
    const value = { id, object: 'subscription', status: 'active', customer: `cus_${orgId}`, currency: orgId === 'org_goa' ? 'inr' : 'usd', metadata: { org_id: orgId, plan_code: 'professional' }, items: { data: [{ current_period_end: periodEnd }] }, ...extra };
    fake.subscriptions.set(id, value);
    return value;
  };
  const deliver = (type: string, object: Record<string, unknown>, secret = HOOK) => {
    const body = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type, data: { object } });
    return billingHook(new NextRequest('https://app.stayflo.test/api/webhooks/stripe-billing', { method: 'POST', body, headers: { 'stripe-signature': signStripeBody(secret, body) } }));
  };
  const syncAudits = async (orgId: Org) => db().select().from(auditLog).where(and(eq(auditLog.orgId, orgId), eq(auditLog.action, 'billing.stripe_sync')));

  beforeAll(async () => {
    h.testDb = await createTestDb();
    vi.stubGlobal('fetch', fakeFetch);
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    vi.stubEnv('STRIPE_BILLING_SECRET_KEY', KEY);
    vi.stubEnv('STRIPE_BILLING_WEBHOOK_SECRET', HOOK);
    fake.sent = [];
    fake.subscriptions.clear();
    await systemTransaction(db(), async (tx) => {
      for (const [orgId, country] of Object.entries(GROUPS)) {
        await tx.insert(organization).values({ id: orgId, name: orgId, clerkUpdatedAt: 1 });
        await tx.insert(orgMember).values([['user_owner', 'org:admin'], ['user_fd', 'org:member']].map(([userId, clerkRole]) => ({ orgId, userId: userId!, displayName: userId!, clerkRole: clerkRole!, clerkMembershipId: `m_${orgId}_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
        const currency = country === 'IN' ? 'INR' : country === 'NP' ? 'NPR' : 'EUR';
        await tx.insert(property).values({ orgId, slug: `hotel-${country.toLowerCase()}`, name: 'Hotel', country, currency, timezone: country === 'NP' ? 'Asia/Kathmandu' : 'Europe/Lisbon', fiscalCalendar: country === 'NP' ? 'nepal' : country === 'IN' ? 'april' : 'gregorian', currentBusinessDate: '2026-12-07' });
        // Every group starts on the professional trial (made with the organization, migration 0081): 20 days left
        await tx.update(subscription).set({ planCode: 'professional', status: 'trialing', currentPeriodEnd: new Date(Date.now() + 20 * DAY) }).where(eq(subscription.orgId, orgId));
      }
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('prices plans by market: INR for India, USD elsewhere, and Nepal stays on manual NPR billing', async () => {
    const goa = await billing('org_goa');

    expect(goa.upgrade).toMatchObject({ kind: 'stripe', subscribed: false });
    expect(goa.plans.map(p => [p.code, p.priceMinor, p.currency])).toEqual([['starter', '199900', 'INR'], ['professional', '599900', 'INR'], ['group', '1499900', 'INR']]);

    const lisbon = await billing('org_lisbon');

    expect(lisbon.upgrade.kind).toBe('stripe');
    expect(lisbon.plans.map(p => [p.priceMinor, p.currency])).toEqual([['2900', 'USD'], ['7900', 'USD'], ['19900', 'USD']]);

    const pokhara = await billing('org_pokhara');

    expect(pokhara.upgrade.kind).toBe('contact');
    expect(pokhara.plans.every(p => p.currency === 'NPR')).toBe(true);

    // Without StayFlo's Stripe set up, groups abroad are invoiced by hand too (in their own currency's prices)
    vi.stubEnv('STRIPE_BILLING_SECRET_KEY', '');

    expect((await billing('org_goa')).upgrade.kind).toBe('contact');
  });

  it('opens Checkout in the group\'s currency, keeping the trial, and refuses Nepal and non-admins', async () => {
    as('org_goa');
    const goa = await call(startBillingCheckout, { planCode: 'professional' });

    expect(goa).toMatchObject({ ok: true, data: { url: 'https://checkout.stripe.com/c/pay/cs_sub_1' } });

    const { auth, form } = fake.sent[0]!;

    expect(auth).toBe(`Bearer ${KEY}`);
    expect(Object.fromEntries(form)).toMatchObject({
      'mode': 'subscription',
      'client_reference_id': 'org_goa',
      'line_items[0][price_data][currency]': 'inr',
      'line_items[0][price_data][unit_amount]': '599900',
      'line_items[0][price_data][recurring][interval]': 'month',
      'subscription_data[metadata][org_id]': 'org_goa',
      'subscription_data[metadata][plan_code]': 'professional',
      'success_url': 'https://app.stayflo.test/en/dashboard/billing?checkout=success',
    });
    // The 20 days of trial left carry into Stripe, so the first charge comes when it ends
    expect(Number(form.get('subscription_data[trial_end]')) * 1000).toBeCloseTo((await subOf('org_goa')).currentPeriodEnd.getTime(), -4);
    // Nothing changed yet: only Stripe's webhook does that
    expect(await subOf('org_goa')).toMatchObject({ provider: 'manual', status: 'trialing' });
    expect(await db().select().from(auditLog).where(and(eq(auditLog.orgId, 'org_goa'), eq(auditLog.action, 'billing.checkout')))).toHaveLength(1);

    as('org_lisbon');

    expect((await call(startBillingCheckout, { planCode: 'starter' })).ok).toBe(true);
    expect(Object.fromEntries(fake.sent[1]!.form)).toMatchObject({ 'line_items[0][price_data][currency]': 'usd', 'line_items[0][price_data][unit_amount]': '2900' });

    as('org_pokhara');

    expect(await call(startBillingCheckout, { planCode: 'starter' })).toMatchObject({ ok: false, error: { fieldErrors: { planCode: ['manual_market'] } } });

    as('org_goa', 'user_fd', 'org:member');

    expect(await call(startBillingCheckout, { planCode: 'starter' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(fake.sent).toHaveLength(2);
  });

  it('syncs the subscription from Stripe once, however often the webhook arrives, and refuses forged ones', async () => {
    const sub = remote('sub_goa_1', 'org_goa');

    expect((await deliver('customer.subscription.created', sub, 'whsec_attacker_00000000')).status).toBe(401);
    expect(await subOf('org_goa')).toMatchObject({ provider: 'manual' });

    // The event's own copy is never used: a tampered plan in the event changes nothing
    expect(await (await deliver('customer.subscription.created', { ...sub, metadata: { org_id: 'org_goa', plan_code: 'group' } })).json()).toEqual({ outcome: 'synced' });
    expect(await (await deliver('checkout.session.completed', { id: 'cs_sub_1', subscription: 'sub_goa_1' })).json()).toEqual({ outcome: 'unchanged' });
    expect(await (await deliver('invoice.paid', { id: 'in_1', subscription: 'sub_goa_1' })).json()).toEqual({ outcome: 'unchanged' });

    expect(await subOf('org_goa')).toMatchObject({ provider: 'stripe', providerRef: 'sub_goa_1', providerCustomer: 'cus_org_goa', currency: 'INR', planCode: 'professional', status: 'active' });
    expect(await syncAudits('org_goa')).toHaveLength(1);
    expect((await billing('org_goa')).upgrade).toMatchObject({ kind: 'stripe', subscribed: true });

    // Subscribed: no second checkout, the portal instead
    expect(await call(startBillingCheckout, { planCode: 'group' })).toMatchObject({ ok: false, error: { fieldErrors: { planCode: ['subscribed'] } } });
    expect(await call(openBillingPortal, {})).toMatchObject({ ok: true, data: { url: 'https://billing.stripe.com/p/session/bps_1' } });
    expect(fake.sent.at(-1)!.form.get('customer')).toBe('cus_org_goa');

    // A failed renewal, then cancelled in the portal
    remote('sub_goa_1', 'org_goa', { status: 'past_due' });
    await deliver('invoice.payment_failed', { id: 'in_2', subscription: 'sub_goa_1' });

    expect((await subOf('org_goa')).status).toBe('past_due');

    remote('sub_goa_1', 'org_goa', { status: 'canceled' });
    await deliver('customer.subscription.deleted', { id: 'sub_goa_1' });

    expect((await subOf('org_goa')).status).toBe('cancelled');
    expect(await syncAudits('org_goa')).toHaveLength(3);

    // Subscribing again reuses the Stripe customer; the new subscription replaces the cancelled one
    expect((await call(startBillingCheckout, { planCode: 'starter' })).ok).toBe(true);
    expect(fake.sent.at(-1)!.form.get('customer')).toBe('cus_org_goa');

    await deliver('customer.subscription.created', remote('sub_goa_2', 'org_goa', { metadata: { org_id: 'org_goa', plan_code: 'starter' } }));

    expect(await subOf('org_goa')).toMatchObject({ providerRef: 'sub_goa_2', planCode: 'starter', status: 'active' });

    // A late event about the old subscription doesn't overwrite the new one
    expect(await (await deliver('customer.subscription.updated', { id: 'sub_goa_1' })).json()).toEqual({ outcome: 'stale' });
    expect((await subOf('org_goa')).providerRef).toBe('sub_goa_2');
  });

  it('bills two groups in two currencies side by side, and ignores what isn\'t a subscription of ours', async () => {
    await deliver('customer.subscription.created', remote('sub_goa_1', 'org_goa'));
    await deliver('customer.subscription.created', remote('sub_lisbon_1', 'org_lisbon', { status: 'trialing', metadata: { org_id: 'org_lisbon', plan_code: 'starter' } }));

    expect(await subOf('org_goa')).toMatchObject({ currency: 'INR', status: 'active', planCode: 'professional' });
    expect(await subOf('org_lisbon')).toMatchObject({ currency: 'USD', status: 'trialing', planCode: 'starter' });

    // Another product's subscription in the same Stripe account, an event we don't act on, an unpaid first invoice
    expect(await (await deliver('customer.subscription.created', remote('sub_other', 'org_goa', { metadata: {} }))).json()).toEqual({ outcome: 'not_ours' });
    expect(await (await deliver('charge.refunded', { id: 'ch_1' })).json()).toEqual({ outcome: 'ignored' });
    expect(await (await deliver('customer.subscription.created', remote('sub_pokhara', 'org_pokhara', { status: 'incomplete' }))).json()).toEqual({ outcome: 'incomplete' });
    expect((await subOf('org_pokhara')).provider).toBe('manual');
  });
});
