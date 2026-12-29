import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createHmac, randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as razorpayGet, POST as razorpayPost } from '@/app/api/webhooks/razorpay/route';
import { GET as stripeGet, POST as stripePost } from '@/app/api/webhooks/stripe/route';
import { seedAccounting } from '@/features/accounting';
import { postCharge } from '@/features/folio/actions';
import { onlineGateways } from '@/features/payments';
import { createPaymentIntent, refundViaGateway, saveGateway } from '@/features/payments/actions';
import { getCollectableGateways } from '@/features/payments/queries';
import { createReservation } from '@/features/reservations/actions';
import { chargeCode, folio, guest, organization, orgMember, payment, paymentIntent, property, propertyMember, propertySecret, ratePlan, ratePrice, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { signStripeBody } from '@/utils/stripe';

// Stripe and Razorpay (Unit 12.4, FR-24.4) end to end against fakes behind fetch: offered only for their
// currencies, keys checked against the mode and stored encrypted, payment links, signed webhooks that
// settle an intent once however often they arrive, forged ones refused, and refunds through the gateway.

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'host': 'hotel.test', 'x-forwarded-proto': 'https' }) }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_abroad';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };
const STRIPE_KEY = 'sk_test_51HotelOwnKey000';
const STRIPE_HOOK = 'whsec_lakeside_000000000000';
const RZP = { keyId: 'rzp_test_GoaKey01', secretKey: 'goaSecret0123', webhookSecret: 'goa_hook_secret' };

describe('Stripe and Razorpay gateways (Unit 12.4)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (slug: string, fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: slug, propertyId: ids[slug], idempotencyKey: crypto.randomUUID(), input });

  /** A booking with one night charged, and its first folio window. */
  const folioWith = async (slug: string, amount: string) => {
    as('user_fd');
    const made = await call(slug, createReservation, { guestId: ids.guest, roomTypeId: ids[`${slug}_type`], ratePlanId: ids[`${slug}_plan`], arrival: day(0), departure: day(1), adults: 1, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(made.ok).toBe(true);

    const [window] = await db().select({ id: folio.id }).from(folio).where(and(eq(folio.reservationId, made.data.id), eq(folio.windowNo, 1)));
    const [misc] = await db().select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids[slug]!), eq(chargeCode.code, 'MISC')));

    expect((await call(slug, postCharge, { folioId: window!.id, chargeCodeId: misc!.id, quantity: 1, unitPrice: amount, taxInclusive: true, description: null })).ok).toBe(true);

    return window!.id;
  };

  /** Fake providers: Checkout sessions and payment links by id, refunds asked for, and what was sent. */
  const fake = {
    sessions: new Map<string, { amount: number; currency: string; status: string; paid: string; pi: string | null }>(),
    links: new Map<string, { amount: number; status: string; payment: string | null }>(),
    refunds: [] as Array<{ url: string; body: string }>,
    sent: [] as Array<{ url: string; auth: string; body: string }>,
  };
  const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const target = new URL(String(url));
    const body = String(init?.body ?? '');
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    fake.sent.push({ url: target.toString(), auth: String((init?.headers as Record<string, string>).Authorization), body });
    if (target.host === 'api.stripe.com') {
      if (target.pathname === '/v1/checkout/sessions') {
        const form = new URLSearchParams(body);
        const id = `cs_test_${fake.sessions.size + 1}`;
        fake.sessions.set(id, { amount: Number(form.get('line_items[0][price_data][unit_amount]')), currency: form.get('line_items[0][price_data][currency]')!, status: 'open', paid: 'unpaid', pi: null });
        return json(200, { id, url: `https://checkout.stripe.com/c/pay/${id}`, expires_at: Number(form.get('expires_at')), status: 'open' });
      }
      const session = /^\/v1\/checkout\/sessions\/(\w+)$/.exec(target.pathname);
      if (session) {
        const s = fake.sessions.get(session[1]!);
        return s ? json(200, { id: session[1], status: s.status, payment_status: s.paid, amount_total: s.amount, currency: s.currency, payment_intent: s.pi }) : json(404, { error: { code: 'resource_missing' } });
      }
      if (target.pathname === '/v1/refunds') {
        fake.refunds.push({ url: target.toString(), body });
        return json(200, { id: 're_1', status: 'succeeded' });
      }
    }
    if (target.host === 'api.razorpay.com') {
      if (target.pathname === '/v1/payment_links') {
        const sent = JSON.parse(body);
        const id = `plink_${fake.links.size + 1}`;
        fake.links.set(id, { amount: sent.amount, status: 'created', payment: null });
        return json(200, { id, short_url: `https://rzp.io/i/${id}`, expire_by: sent.expire_by, status: 'created' });
      }
      const link = /^\/v1\/payment_links\/(\w+)$/.exec(target.pathname);
      if (link) {
        const l = fake.links.get(link[1]!);
        return l ? json(200, { id: link[1], status: l.status, amount: l.amount, amount_paid: l.status === 'paid' ? l.amount : 0, currency: 'INR', payments: l.payment ? [{ payment_id: l.payment, status: 'captured', amount: l.amount }] : null }) : json(400, { error: { code: 'BAD_REQUEST_ERROR' } });
      }
      if (/^\/v1\/payments\/\w+\/refund$/.test(target.pathname)) {
        fake.refunds.push({ url: target.toString(), body });
        return json(200, { id: 'rfnd_1' });
      }
    }
    return json(404, {});
  });

  const stripeEvent = (type: string, sessionId: string) => JSON.stringify({ id: `evt_${sessionId}`, type, data: { object: { id: sessionId, object: 'checkout.session' } } });
  const stripeHook = (body: string, secret = STRIPE_HOOK) =>
    stripePost(new NextRequest(`https://hotel.test/api/webhooks/stripe?o=${ORG}&p=${ids.lakeside}`, { method: 'POST', body, headers: { 'stripe-signature': signStripeBody(secret, body) } }));
  const razorpayEvent = (event: string, linkId: string) => JSON.stringify({ entity: 'event', event, payload: { payment_link: { entity: { id: linkId } } } });
  const razorpayHook = (body: string, secret = RZP.webhookSecret) =>
    razorpayPost(new NextRequest(`https://hotel.test/api/webhooks/razorpay?o=${ORG}&p=${ids.goa}`, { method: 'POST', body, headers: { 'x-razorpay-signature': createHmac('sha256', secret).update(body).digest('hex') } }));
  const paymentsOn = (folioId: string) => db().select().from(payment).where(eq(payment.folioId, folioId));

  beforeAll(async () => {
    h.testDb = await createTestDb();
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    vi.stubGlobal('fetch', fakeFetch);
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    fake.sessions.clear();
    fake.links.clear();
    fake.refunds = [];
    fake.sent = [];
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Abroad', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_acc'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      for (const [slug, currency, country, tz] of [['lakeside', 'USD', 'US', 'America/New_York'], ['goa', 'INR', 'IN', 'Asia/Kolkata']] as const) {
        const [p] = await tx.insert(property).values({ orgId: ORG, slug, name: slug, currency, country, timezone: tz, fiscalCalendar: country === 'IN' ? 'april' : 'gregorian', currentBusinessDate: TODAY }).returning({ id: property.id });
        ids[slug] = p!.id;
        await tx.insert(propertyMember).values([
          { orgId: ORG, propertyId: p!.id, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
          { orgId: ORG, propertyId: p!.id, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
        ]);
        await seedAccounting(tx, { orgId: ORG, propertyId: p!.id });
        const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: p!.id, code: 'STD', name: 'Standard', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
        ids[`${slug}_type`] = type!.id;
        await tx.insert(roomTypeInventory).values([0, 1, 2].map(i => ({ orgId: ORG, propertyId: p!.id, roomTypeId: type!.id, stayDate: day(i), physical: 3 })));
        const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: p!.id, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
        ids[`${slug}_plan`] = plan!.id;
        await tx.insert(ratePrice).values([0, 1, 2].map(i => ({ orgId: ORG, propertyId: p!.id, ratePlanId: plan!.id, roomTypeId: type!.id, stayDate: day(i), amountMinor: 100_00n })));
      }
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Priya', nationality: 'IN' }).returning({ id: guest.id });
      ids.guest = g!.id;
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await h.testDb?.close();
  });

  const setUpStripe = (extra: object = {}) => {
    as('user_acc');
    return call('lakeside', saveGateway, { provider: 'stripe', enabled: true, testMode: true, secretKey: STRIPE_KEY, webhookSecret: STRIPE_HOOK, ...extra });
  };
  const setUpRazorpay = (slug = 'goa') => {
    as('user_acc');
    return call(slug, saveGateway, { provider: 'razorpay', enabled: true, testMode: true, ...RZP });
  };

  it('offers each gateway only in its currencies: Stripe for USD, Razorpay and Stripe for INR, neither Khalti', async () => {
    expect((await setUpStripe()).ok).toBe(true);
    expect((await setUpRazorpay()).ok).toBe(true);

    // Stripe on the INR property too, with its own account
    as('user_acc');

    expect((await call('goa', saveGateway, { provider: 'stripe', enabled: true, testMode: true, secretKey: 'sk_test_GoaStripe0000000', webhookSecret: 'whsec_goa_0000000000000' })).ok).toBe(true);

    as('user_fd');

    expect(await getCollectableGateways(await requireTenant('lakeside'))).toEqual(['stripe']);
    expect(await getCollectableGateways(await requireTenant('goa'))).toEqual(['razorpay', 'stripe']);
    expect(await tenantTransaction(db(), { orgId: ORG }, tx => onlineGateways(tx, { orgId: ORG, propertyId: ids.goa! }, 'INR'))).toEqual(['razorpay', 'stripe']);

    // A gateway that doesn't take the property's currency is refused before any call
    const folioId = await folioWith('lakeside', '100');
    const sentBefore = fake.sent.length;

    expect(await call('lakeside', createPaymentIntent, { folioId, provider: 'razorpay', amount: '100' })).toMatchObject({ ok: false, error: { fieldErrors: { provider: ['currency'] } } });
    expect(await call('lakeside', createPaymentIntent, { folioId, provider: 'khalti', amount: '100' })).toMatchObject({ ok: false, error: { fieldErrors: { provider: ['currency'] } } });
    expect(fake.sent.length).toBe(sentBefore);
  });

  it('refuses a key of the other mode, and stores the credentials only encrypted', async () => {
    expect(await setUpStripe({ testMode: false })).toMatchObject({ ok: false, error: { fieldErrors: { secretKey: ['test_key_in_live'] } } });
    expect(await setUpStripe({ secretKey: 'sk_live_51HotelOwnKey000' })).toMatchObject({ ok: false, error: { fieldErrors: { secretKey: ['live_key_in_test'] } } });
    expect(await setUpStripe({ webhookSecret: '' })).toMatchObject({ ok: false, error: { fieldErrors: { webhookSecret: ['required'] } } });
    expect((await setUpStripe()).ok).toBe(true);

    as('user_acc');

    expect(await call('goa', saveGateway, { provider: 'razorpay', enabled: true, testMode: false, ...RZP })).toMatchObject({ ok: false, error: { fieldErrors: { keyId: ['test_key_in_live'] } } });

    const stored = await db().select().from(propertySecret).where(eq(propertySecret.propertyId, ids.lakeside!));

    expect(stored).toHaveLength(1);
    expect(stored[0]!.name).toBe('stripe.credentials');
    expect(stored[0]!.ciphertext).not.toContain('sk_test');
    expect(stored[0]!.ciphertext).not.toContain('whsec');
  });

  it('takes a Stripe payment once, however often the webhook and the guest come back', async () => {
    await setUpStripe();
    const folioId = await folioWith('lakeside', '125.50');
    const made = await call('lakeside', createPaymentIntent, { folioId, provider: 'stripe', amount: '125.50' });

    expect(made).toMatchObject({ ok: true, data: { provider: 'stripe', paymentUrl: 'https://checkout.stripe.com/c/pay/cs_test_1', amountMinor: '12550' } });

    const asked = fake.sent.find(s => s.url.endsWith('/v1/checkout/sessions'))!;

    expect(asked.auth).toBe(`Bearer ${STRIPE_KEY}`);
    expect(new URLSearchParams(asked.body).get('line_items[0][price_data][currency]')).toBe('usd');
    expect(new URLSearchParams(asked.body).get('success_url')).toBe(`https://hotel.test/api/webhooks/stripe?o=${ORG}&i=${made.data.id}`);

    // Signed but still unpaid at Stripe: nothing posts
    expect(await (await stripeHook(stripeEvent('checkout.session.completed', 'cs_test_1'))).json()).toEqual({ outcome: 'settled' });
    expect(await paymentsOn(folioId)).toHaveLength(0);

    Object.assign(fake.sessions.get('cs_test_1')!, { status: 'complete', paid: 'paid', pi: 'pi_lakeside_1' });

    // A forged event (wrong secret) is refused and changes nothing
    expect((await stripeHook(stripeEvent('checkout.session.completed', 'cs_test_1'), 'whsec_attacker_00000000')).status).toBe(401);
    expect(await paymentsOn(folioId)).toHaveLength(0);

    // Delivered, delivered again, and the guest's browser back: one payment
    for (let i = 0; i < 2; i++) {
      const answer = await stripeHook(stripeEvent('checkout.session.completed', 'cs_test_1'));

      expect(answer.status).toBe(200);
    }
    const back = await stripeGet(new NextRequest(`https://hotel.test/api/webhooks/stripe?o=${ORG}&i=${made.data.id}`));

    expect(back.headers.get('location')).toBe('https://hotel.test/payment/succeeded');

    const posted = await paymentsOn(folioId);

    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ method: 'stripe', amountMinor: 12550n, reference: 'pi_lakeside_1', paymentIntentId: made.data.id });
    expect((await db().select().from(paymentIntent).where(eq(paymentIntent.id, made.data.id)))[0]).toMatchObject({ status: 'succeeded', transactionId: 'pi_lakeside_1' });

    // Events it doesn't act on are acknowledged; one for a session it doesn't know changes nothing
    expect(await (await stripeHook(JSON.stringify({ id: 'evt_x', type: 'charge.succeeded', data: { object: { id: 'ch_1' } } }))).json()).toEqual({ outcome: 'ignored' });
    expect(await (await stripeHook(stripeEvent('checkout.session.completed', 'cs_unknown'))).json()).toEqual({ outcome: 'unknown_reference' });

    // A refund goes back through Stripe against the payment intent
    as('user_acc');
    const refunded = await call('lakeside', refundViaGateway, { folioId, paymentId: posted[0]!.id, amount: '25.50', reason: 'Late check-out waived' });

    expect(refunded.ok).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(fake.refunds[0]!.body))).toEqual({ payment_intent: 'pi_lakeside_1', amount: '2550' });
  });

  it('takes a Razorpay payment once, however often the webhook comes, and refunds it', async () => {
    await setUpRazorpay();
    const folioId = await folioWith('goa', '4500');
    const made = await call('goa', createPaymentIntent, { folioId, provider: 'razorpay', amount: '4500' });

    expect(made).toMatchObject({ ok: true, data: { provider: 'razorpay', paymentUrl: 'https://rzp.io/i/plink_1', amountMinor: '450000' } });
    expect(JSON.parse(fake.sent.find(s => s.url.endsWith('/v1/payment_links'))!.body)).toMatchObject({ amount: 450000, currency: 'INR', reference_id: made.data.id, callback_url: `https://hotel.test/api/webhooks/razorpay?o=${ORG}&i=${made.data.id}` });

    Object.assign(fake.links.get('plink_1')!, { status: 'paid', payment: 'pay_goa_1' });

    expect((await razorpayHook(razorpayEvent('payment_link.paid', 'plink_1'), 'not_the_secret')).status).toBe(401);
    expect(await paymentsOn(folioId)).toHaveLength(0);

    for (let i = 0; i < 3; i++) {
      expect((await razorpayHook(razorpayEvent('payment_link.paid', 'plink_1'))).status).toBe(200);
    }
    const back = await razorpayGet(new NextRequest(`https://hotel.test/api/webhooks/razorpay?o=${ORG}&i=${made.data.id}&razorpay_payment_link_status=paid`));

    expect(back.headers.get('location')).toBe('https://hotel.test/payment/succeeded');

    const posted = await paymentsOn(folioId);

    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ method: 'razorpay', amountMinor: 450000n, reference: 'pay_goa_1' });

    as('user_acc');

    expect((await call('goa', refundViaGateway, { folioId, paymentId: posted[0]!.id, amount: '4500', reason: 'Booking cancelled by the hotel' })).ok).toBe(true);
    expect(fake.refunds[0]!.url).toBe('https://api.razorpay.com/v1/payments/pay_goa_1/refund');
    // The whole payment: no amount, and the intent is marked refunded
    expect(fake.refunds[0]!.body).toBe('{}');
    expect((await db().select().from(paymentIntent).where(eq(paymentIntent.id, made.data.id)))[0]!.status).toBe('refunded');
  });

  it('marks an expired link expired from its webhook, and never posts for it', async () => {
    await setUpRazorpay();
    const folioId = await folioWith('goa', '100');
    const made = await call('goa', createPaymentIntent, { folioId, provider: 'razorpay', amount: '100' });
    Object.assign(fake.links.get('plink_1')!, { status: 'expired' });

    expect(await (await razorpayHook(razorpayEvent('payment_link.expired', 'plink_1'))).json()).toEqual({ outcome: 'settled' });
    expect((await db().select().from(paymentIntent).where(eq(paymentIntent.id, made.data.id)))[0]!.status).toBe('expired');
    expect(await paymentsOn(folioId)).toHaveLength(0);
  });
});
