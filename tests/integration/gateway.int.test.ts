import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as fonepayGet, POST as fonepayPost } from '@/app/api/webhooks/fonepay/route';
import { GET as khaltiCallback } from '@/app/api/webhooks/khalti/route';
import { seedAccounting } from '@/features/accounting';
import { postCharge, refundPayment } from '@/features/folio/actions';
import { pollIntents, verifyIntent } from '@/features/payments';
import { checkPaymentIntent, createPaymentIntent, refundViaGateway, saveGateway } from '@/features/payments/actions';
import { fonepaySignature, NOTIFICATION_FIELDS } from '@/features/payments/providers/fonepay';
import { getGatewaySettings, getIntents } from '@/features/payments/queries';
import { createReservation } from '@/features/reservations/actions';
import { auditLog, chargeCode, folio, folioPosting, guest, organization, orgMember, outbox, payment, paymentIntent, property, propertyMember, propertySecret, ratePlan, ratePrice, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Khalti (Unit 4.5) and Fonepay (Unit 4.6) end to end against fakes behind fetch: encrypted settings,
// payment links and QRs, the callback, notifications and the poll job settling an intent once, tampered
// amounts and forged signatures refused, refunds through the gateway, against one in-process database.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'host': 'hotel.test', 'x-forwarded-proto': 'https' }) }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('Khalti gateway (Unit 4.5)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', flex: '', asha: '', room101: '' };
  const codes: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const book = async (plan = ids.bar, arrival = 0, departure = 2) => {
    const result = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: plan, arrival: day(arrival), departure: day(departure), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const windowOf = async (id: string, no = 1) => (await db().select({ id: folio.id }).from(folio).where(and(eq(folio.reservationId, id), eq(folio.windowNo, no))))[0]!.id;
  const ctx = async () => {
    as('user_fom');
    return requireTenant('pokhara');
  };
  const charge = (folioId: string, code: string, unitPrice: string, extra: object = {}) =>
    call(postCharge, { folioId, chargeCodeId: codes[code], quantity: 1, unitPrice, taxInclusive: false, description: null, ...extra });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_acc', 'user_hka'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.pokhara });
      for (const c of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode)) {
        codes[c.code] = c.id;
      }
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const [r] = await tx.insert(room).values({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', floor: '1', hkStatus: 'inspected' }).returning({ id: room.id });
      ids.room101 = r!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 3 })));
      const plans = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } },
        { orgId: ORG, propertyId: ids.pokhara, code: 'FLEX', name: 'Flexible', cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } },
      ]).returning({ id: ratePlan.id, code: ratePlan.code });
      ids.bar = plans.find(x => x.code === 'BAR')!.id;
      ids.flex = plans.find(x => x.code === 'FLEX')!.id;
      await tx.insert(ratePrice).values(plans.flatMap(plan => Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: plan.id, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 5_000_00n }))));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'GB' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  /** A fake Khalti: links it made, and what each lookup answers. */
  const khalti = {
    links: new Map<string, { amount: number; orderId: string; returnUrl: string; status: string; paid: number; txn: string | null }>(),
    refunds: [] as Array<{ txn: string; body: unknown }>,
    initiateStatus: 200,
    refundStatus: 200,
    keys: [] as string[],
  };
  /** A fake Fonepay: QRs it made by PRN, and what its status check answers. */
  const FONEPAY_KEY = 'fonepay_secret_123';
  const fonepay = { qrs: new Map<string, { amount: string; status: string; trace: number | null }>(), bodies: [] as any[] };
  const fakeFetch = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path.startsWith('/api/merchant/merchantDetailsForThirdParty/')) {
      const body = JSON.parse(String(init?.body ?? '{}'));
      fonepay.bodies.push(body);
      const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
      if (path.endsWith('/thirdPartyDynamicQrDownload')) {
        if (body.dataValidation !== fonepaySignature(FONEPAY_KEY, [body.amount, body.prn, body.merchantCode, body.remarks1, body.remarks2])) {
          return json(200, { success: false, message: 'Invalid data validation', statusCode: 400 });
        }
        fonepay.qrs.set(body.prn, { amount: body.amount, status: 'pending', trace: null });
        return json(200, { success: true, qrMessage: `EMV${body.prn}`, status: 'CREATED', statusCode: 201 });
      }
      const qr = fonepay.qrs.get(body.prn);
      if (body.dataValidation !== fonepaySignature(FONEPAY_KEY, [body.prn, body.merchantCode]) || !qr) {
        return json(400, { message: 'Invalid' });
      }
      return json(200, { prn: body.prn, merchantCode: body.merchantCode, paymentStatus: qr.status, fonepayTraceId: qr.trace });
    }
    khalti.keys.push(String((init?.headers as Record<string, string>).Authorization));
    const body = JSON.parse(String(init?.body ?? '{}'));
    const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
    if (path === '/api/v2/epayment/initiate/') {
      if (khalti.initiateStatus !== 200) {
        return json(khalti.initiateStatus, { detail: 'Invalid token.' });
      }
      const pidx = `pidx${khalti.links.size + 1}`;
      khalti.links.set(pidx, { amount: body.amount, orderId: body.purchase_order_id, returnUrl: body.return_url, status: 'Initiated', paid: body.amount, txn: null });
      return json(200, { pidx, payment_url: `https://test-pay.khalti.com/?pidx=${pidx}`, expires_at: new Date(Date.now() + 60 * 60_000).toISOString(), expires_in: 3600 });
    }
    if (path === '/api/v2/epayment/lookup/') {
      const link = khalti.links.get(body.pidx);
      return link ? json(200, { pidx: body.pidx, total_amount: link.paid, status: link.status, transaction_id: link.txn, fee: 0, refunded: false }) : json(404, { detail: 'Not found.' });
    }
    const refund = /^\/api\/merchant-transaction\/(\w+)\/refund\/$/.exec(path);
    if (refund) {
      khalti.refunds.push({ txn: refund[1]!, body });
      return json(khalti.refundStatus, { detail: khalti.refundStatus === 200 ? 'Transaction refund successful.' : 'Refund failed' });
    }
    return json(404, {});
  });
  const pays = (pidx: string, extra: Partial<{ status: string; paid: number }> = {}) => {
    const link = khalti.links.get(pidx)!;
    Object.assign(link, { status: 'Completed', txn: `TXN${pidx}`, ...extra });
  };
  const back = (intentId: string, pidx: string, org = ORG) =>
    khaltiCallback(new NextRequest(`https://hotel.test/api/webhooks/khalti?o=${org}&i=${intentId}&pidx=${pidx}&status=Completed&amount=1&total_amount=1`));
  const SECRET = 'test_secret_key_f59e8b7d18b4499ca40f68195a846e9b';
  const setUp = async (extra: object = {}) => {
    as('user_acc');
    const saved = await call(saveGateway, { provider: 'khalti', enabled: true, testMode: true, secretKey: SECRET, ...extra });
    as('user_fd');
    return saved;
  };
  const ask = (folioId: string, amount = '1243') => call(createPaymentIntent, { folioId, provider: 'khalti', amount });
  const balance = async (folioId: string) => (await db().select({ amountMinor: folioPosting.amountMinor }).from(folioPosting).where(eq(folioPosting.folioId, folioId))).reduce((sum, p) => sum + p.amountMinor, 0n);
  const intentOf = async (id: string) => (await db().select().from(paymentIntent).where(eq(paymentIntent.id, id)))[0]!;

  beforeAll(() => {
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    vi.stubGlobal('fetch', fakeFetch);
  });

  beforeEach(() => {
    fonepay.qrs.clear();
    fonepay.bodies = [];
    khalti.links.clear();
    khalti.refunds = [];
    khalti.keys = [];
    khalti.initiateStatus = 200;
    khalti.refundStatus = 200;
  });

  it('stores the key encrypted, never shows it, and only lets payment_provider.manage change it', async () => {
    expect(await call(saveGateway, { provider: 'khalti', enabled: true, testMode: true, secretKey: SECRET })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await call(saveGateway, { provider: 'khalti', enabled: true, testMode: true, secretKey: '' })).toMatchObject({ ok: false, error: { fieldErrors: { secretKey: ['required'] } } });
    expect((await setUp()).ok).toBe(true);

    const [stored] = await db().select().from(propertySecret);

    expect(stored).toMatchObject({ name: 'khalti.credentials', keyVersion: 1 });
    expect(stored!.ciphertext).not.toContain('test_secret');
    expect(Buffer.from(stored!.ciphertext, 'base64').toString('utf8')).not.toContain('test_secret');

    const settings = await getGatewaySettings(await ctx());

    expect(settings.khalti).toMatchObject({ enabled: true, testMode: true, encryptionReady: true });
    expect(JSON.stringify(settings)).not.toContain('test_secret');

    const audits = await db().select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'payment_provider.save'));

    expect(JSON.stringify(audits)).not.toContain('test_secret');

    // A blank key keeps the stored one; switching to live keeps it too
    as('user_acc');

    expect((await call(saveGateway, { provider: 'khalti', enabled: true, testMode: false, secretKey: '' })).ok).toBe(true);
    expect((await db().select().from(propertySecret))[0]!.ciphertext).toBe(stored!.ciphertext);

    // Without ENCRYPTION_KEY a key can't be saved
    vi.stubEnv('ENCRYPTION_KEY', '');

    expect(await call(saveGateway, { provider: 'khalti', enabled: true, testMode: true, secretKey: SECRET })).toMatchObject({ ok: false, error: { fieldErrors: { secretKey: ['no_encryption'] } } });

    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
  });

  it('asks Khalti for a link with the decrypted key, our return URL and paisa', async () => {
    const w1 = await windowOf(await book());

    expect(await ask(w1)).toMatchObject({ ok: false, error: { fieldErrors: { provider: ['not_configured'] } } });

    await setUp();

    expect(await ask(w1, '5')).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['minimum', '10.00'] } } });

    as('user_hka');

    expect(await ask(w1)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    const made = await ask(w1);

    expect(made).toMatchObject({ ok: true, data: { paymentUrl: 'https://test-pay.khalti.com/?pidx=pidx1', amountMinor: '124300' } });
    expect(khalti.keys).toEqual([`Key ${SECRET}`]);

    const link = khalti.links.get('pidx1')!;

    expect(link).toMatchObject({ amount: 124300, orderId: made.data.id });
    expect(link.returnUrl).toBe(`https://hotel.test/api/webhooks/khalti?o=${ORG}&i=${made.data.id}`);
    expect(await intentOf(made.data.id)).toMatchObject({ status: 'pending', providerRef: 'pidx1', testMode: true, amountMinor: 124300n, folioId: w1 });
    expect((await getIntents(await ctx(), [w1])).map(i => i.status)).toEqual(['pending']);

    // Khalti refusing the key leaves nothing behind
    as('user_fd');
    khalti.initiateStatus = 401;

    expect(await ask(w1)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { provider: ['unauthorized'] } } });
    expect(await db().select().from(paymentIntent)).toHaveLength(1);
  });

  it('posts a paid intent once, however often the guest comes back or the poll asks', async () => {
    await setUp();
    const w1 = await windowOf(await book());
    await charge(w1, 'FOOD', '1000');
    const made = await ask(w1);

    // Not paid yet: the callback shows "pending" and posts nothing
    expect((await back(made.data.id, 'pidx1')).headers.get('location')).toBe('https://hotel.test/payment/pending');

    pays('pidx1');

    const responses = await Promise.all([back(made.data.id, 'pidx1'), back(made.data.id, 'pidx1')]);

    expect(responses.map(r => [r.status, r.headers.get('location')])).toEqual([[303, 'https://hotel.test/payment/succeeded'], [303, 'https://hotel.test/payment/succeeded']]);

    await tenantTransaction(db(), { orgId: ORG }, tx => verifyIntent({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, intentId: made.data.id }, jobId: 'j', attempt: 1 }));

    const payments = await db().select().from(payment);

    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ kind: 'payment', method: 'khalti', amountMinor: 124300n, reference: 'TXNpidx1', paymentIntentId: made.data.id, createdBy: 'system', businessDate: TODAY });
    expect(await intentOf(made.data.id)).toMatchObject({ status: 'succeeded', paymentId: payments[0]!.id, transactionId: 'TXNpidx1' });
    expect(await balance(w1)).toBe(0n);

    const audits = await db().select({ actorType: auditLog.actorType }).from(auditLog).where(eq(auditLog.action, 'payment.intent_succeeded'));

    expect(audits).toEqual([{ actorType: 'system' }]);
    // Staff "Check status" on a settled intent just reports it
    expect(await call(checkPaymentIntent, { intentId: made.data.id })).toMatchObject({ ok: true, data: { status: 'succeeded' } });
  });

  it('refuses a paid amount that differs from the request, and a callback with the wrong reference', async () => {
    await setUp();
    const w1 = await windowOf(await book());
    await charge(w1, 'FOOD', '1000');
    const made = await ask(w1);
    pays('pidx1');

    // Someone else's pidx (or a forged one) doesn't settle this intent
    expect((await back(made.data.id, 'pidxX')).headers.get('location')).toBe('https://hotel.test/payment/failed');
    expect(await intentOf(made.data.id)).toMatchObject({ status: 'pending' });
    // Unknown org or junk in the query: nothing happens
    expect((await back(made.data.id, 'pidx1', 'org_other')).headers.get('location')).toBe('https://hotel.test/payment/failed');
    expect((await khaltiCallback(new NextRequest('https://hotel.test/api/webhooks/khalti?o=1;drop&i=x'))).headers.get('location')).toBe('https://hotel.test/payment/failed');

    khalti.links.get('pidx1')!.paid = 1000;

    expect((await back(made.data.id, 'pidx1')).headers.get('location')).toBe('https://hotel.test/payment/failed');
    expect(await intentOf(made.data.id)).toMatchObject({ status: 'failed', failure: 'amount_mismatch', paymentId: null });
    expect(await db().select().from(payment)).toEqual([]);
    expect(await balance(w1)).toBe(124300n);
  });

  it('marks cancelled, expired and long-stale links, and polls only what is waiting', async () => {
    await setUp();
    const w1 = await windowOf(await book());
    const [a, b, c] = [await ask(w1), await ask(w1), await ask(w1)];
    khalti.links.get('pidx1')!.status = 'User canceled';
    khalti.links.get('pidx2')!.status = 'Expired';

    const fanned = await systemTransaction(db(), tx => pollIntents({ tx, orgId: null, payload: {}, jobId: 'p', attempt: 1 }));

    expect(fanned).toEqual({ intents: 3 });
    expect((await db().select({ topic: outbox.topic }).from(outbox).where(eq(outbox.topic, 'payments.verify')))).toHaveLength(3);

    for (const made of [a, b]) {
      await tenantTransaction(db(), { orgId: ORG }, tx => verifyIntent({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, intentId: made.data.id }, jobId: 'j', attempt: 1 }));
    }

    expect(await intentOf(a.data.id)).toMatchObject({ status: 'failed', failure: 'User canceled' });
    expect(await intentOf(b.data.id)).toMatchObject({ status: 'expired' });

    // Still "Initiated" long after the link lapsed: given up
    const { settleIntent } = await import('@/features/payments');
    await tenantTransaction(db(), { orgId: ORG }, tx => settleIntent(tx, { orgId: ORG }, c.data.id, { now: new Date(Date.now() + 3 * 60 * 60_000) }));

    expect(await intentOf(c.data.id)).toMatchObject({ status: 'expired', failure: 'stale' });
    expect(await systemTransaction(db(), tx => pollIntents({ tx, orgId: null, payload: {}, jobId: 'p2', attempt: 1 }))).toEqual({ intents: 0 });
  });

  it('refunds a Khalti payment through Khalti, and rolls back when Khalti refuses', async () => {
    await setUp();
    const w1 = await windowOf(await book());
    const made = await ask(w1);
    pays('pidx1');
    await back(made.data.id, 'pidx1');
    const [paid] = await db().select().from(payment);
    const refund = (amount: string) => call(refundViaGateway, { folioId: w1, paymentId: paid!.id, amount, reason: 'Guest overcharged' });

    expect(await refund('500')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');
    khalti.refundStatus = 400;

    expect(await refund('500')).toMatchObject({ ok: false, error: { fieldErrors: { provider: ['rejected'] } } });
    expect(await db().select().from(payment)).toHaveLength(1);

    khalti.refundStatus = 200;

    expect(await refund('500')).toMatchObject({ ok: true });
    expect(khalti.refunds.at(-1)).toEqual({ txn: 'TXNpidx1', body: { amount: 50000 } });
    expect(await refund('743.01')).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_payment', '743.00'] } } });

    const rows = await db().select().from(payment).where(eq(payment.kind, 'refund'));

    expect(rows).toMatchObject([{ method: 'khalti', amountMinor: 50000n, refundsPaymentId: paid!.id, reference: 'khalti TXNpidx1' }]);
    expect(await intentOf(made.data.id)).toMatchObject({ status: 'succeeded' });
    // A manual (cash) payment can't go back through Khalti, but a Khalti one can still be refunded by hand
    expect(await call(refundPayment, { folioId: w1, paymentId: paid!.id, method: 'cash', amount: '100', reference: null, reason: 'Cash back at desk' })).toMatchObject({ ok: true });
  });

  describe('Fonepay (Unit 4.6)', () => {
    const setUpFonepay = async (extra: object = {}) => {
      as('user_acc');
      const saved = await call(saveGateway, { provider: 'fonepay', enabled: true, testMode: true, merchantCode: 'NBQM', username: 'stayflo_api', password: 'p4ssword', secretKey: FONEPAY_KEY, ...extra });
      as('user_fd');
      return saved;
    };
    const showQr = (folioId: string, amount = '1243') => call(createPaymentIntent, { folioId, provider: 'fonepay', amount });
    /** A notification as Fonepay would send it for `prn`, signed with `key` unless `dv` is given. */
    const notification = (prn: string, extra: Record<string, string> = {}, key = FONEPAY_KEY) => {
      const fields: Record<string, string> = { PRN: prn, PID: '8213', PS: 'success', RC: 'successful', UID: 'UID77', BC: 'NIBL', INI: '9800000000', P_AMT: '1243.00', R_AMT: '1243.00', ...extra };
      return { ...fields, DV: fields.DV ?? fonepaySignature(key, NOTIFICATION_FIELDS.map(field => fields[field] ?? '')) };
    };
    const notifyGet = (params: Record<string, string>, target = `o=${ORG}&p=${ids.pokhara}`) =>
      fonepayGet(new NextRequest(`https://hotel.test/api/webhooks/fonepay?${target}&${new URLSearchParams(params)}`));
    const notifyPost = (params: Record<string, string>) =>
      fonepayPost(new NextRequest(`https://hotel.test/api/webhooks/fonepay?o=${ORG}&p=${ids.pokhara}`, { method: 'POST', body: new URLSearchParams(params), headers: { 'content-type': 'application/x-www-form-urlencoded' } }));

    it('saves the four credentials as one encrypted set, all or none', async () => {
      as('user_acc');

      expect(await call(saveGateway, { provider: 'fonepay', enabled: true, testMode: true, merchantCode: 'NBQM', username: 'stayflo_api', password: '', secretKey: '' }))
        .toMatchObject({ ok: false, error: { fieldErrors: { password: ['required'], secretKey: ['required'] } } });
      expect((await setUpFonepay()).ok).toBe(true);

      const [stored] = await db().select().from(propertySecret);

      expect(stored).toMatchObject({ name: 'fonepay.credentials' });
      expect(stored!.ciphertext).not.toContain('NBQM');

      const settings = await getGatewaySettings(await ctx());

      expect(settings.fonepay).toMatchObject({ enabled: true, encryptionReady: true });
      expect(settings.khalti).toMatchObject({ enabled: false, keySavedAt: null });
      expect(JSON.stringify(settings)).not.toContain('p4ssword');

      // All blank keeps them; switching off keeps them too
      expect((await setUpFonepay({ merchantCode: '', username: '', password: '', secretKey: '', enabled: false })).ok).toBe(true);
      expect((await db().select().from(propertySecret))[0]!.ciphertext).toBe(stored!.ciphertext);
    });

    it('asks Fonepay for a signed dynamic QR and keeps its payload', async () => {
      await setUpFonepay();
      const w1 = await windowOf(await book());
      const made = await showQr(w1);
      const prn = made.data.id.replaceAll('-', '');

      expect(made).toMatchObject({ ok: true, data: { provider: 'fonepay', paymentUrl: null, qrPayload: `EMV${prn}`, amountMinor: '124300' } });
      expect(fonepay.bodies[0]).toMatchObject({ amount: '1243.00', prn, merchantCode: 'NBQM', username: 'stayflo_api', password: 'p4ssword' });
      expect(await intentOf(made.data.id)).toMatchObject({ status: 'pending', provider: 'fonepay', providerRef: prn, qrPayload: `EMV${prn}` });
      // Fonepay takes as little as Rs 1; Khalti's minimum doesn't apply
      expect((await showQr(w1, '5')).ok).toBe(true);
    });

    it('settles on a signed notification only after the status check says paid, and posts once', async () => {
      await setUpFonepay();
      const w1 = await windowOf(await book());
      await charge(w1, 'FOOD', '1000');
      const made = await showQr(w1);
      const prn = made.data.id.replaceAll('-', '');

      // Forged: signed with another key, or a field changed after signing
      expect((await notifyGet(notification(prn, {}, 'not_the_key'))).status).toBe(401);
      expect((await notifyGet({ ...notification(prn), P_AMT: '1.00' })).status).toBe(401);
      // Genuine, but Fonepay's status still says pending: nothing posts
      expect(await (await notifyGet(notification(prn))).json()).toEqual({ outcome: 'settled', status: 'pending' });
      expect(await db().select().from(payment)).toEqual([]);

      Object.assign(fonepay.qrs.get(prn)!, { status: 'success', trace: 991 });
      const answers = await Promise.all([notifyGet(notification(prn)), notifyPost(notification(prn))]);

      expect(await Promise.all(answers.map(a => a.json()))).toEqual([{ outcome: 'settled', status: 'succeeded' }, { outcome: 'settled', status: 'succeeded' }]);

      const payments = await db().select().from(payment);

      expect(payments).toHaveLength(1);
      expect(payments[0]).toMatchObject({ method: 'fonepay', amountMinor: 124300n, reference: '991', paymentIntentId: made.data.id, createdBy: 'system' });
      expect(await balance(w1)).toBe(0n);
      // The poll and staff see it settled; Fonepay can't refund, so the gateway refund says so
      expect(await call(checkPaymentIntent, { intentId: made.data.id })).toMatchObject({ ok: true, data: { status: 'succeeded' } });

      as('user_acc');

      expect(await call(refundViaGateway, { folioId: w1, paymentId: payments[0]!.id, amount: '100', reason: 'Overcharged' })).toMatchObject({ ok: false, error: { fieldErrors: { provider: ['no_refund'] } } });
    });

    it('ignores notifications it can\'t place, and the poll settles a QR without one', async () => {
      await setUpFonepay();
      const w1 = await windowOf(await book());
      const made = await showQr(w1);
      const prn = made.data.id.replaceAll('-', '');

      expect(await (await notifyGet(notification('ffffffffffffffffffffffffffffffff'))).json()).toEqual({ outcome: 'unknown_reference' });
      expect((await notifyGet(notification(prn), `o=${ORG}`)).status).toBe(400);
      expect((await notifyGet(notification(prn), `o=org_other&p=${ids.pokhara}`)).status).toBe(401);

      Object.assign(fonepay.qrs.get(prn)!, { status: 'failed' });
      await tenantTransaction(db(), { orgId: ORG }, tx => verifyIntent({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, intentId: made.data.id }, jobId: 'j', attempt: 1 }));

      expect(await intentOf(made.data.id)).toMatchObject({ status: 'failed', paymentId: null });
    });
  });
});
