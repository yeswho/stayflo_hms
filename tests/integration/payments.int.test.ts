import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { postCharge, recordPayment, refundPayment, reversePosting, transferPostings } from '@/features/folio/actions';
import { getFolios } from '@/features/folio/queries';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { createReservation } from '@/features/reservations/actions';
import { chargeCode, folio, folioPosting, guest, organization, orgMember, payment, property, propertyMember, ratePlan, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Manual payments and refunds end to end (Unit 4.4): the payment row and its posting, foreign cash with
// its rate, refunds against a payment or from credit, permissions and the ledger guards, against one
// in-process database.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('payments and refunds (Unit 4.4)', () => {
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
  const stay = async (id: string) => (await db().select().from(reservation).where(eq(reservation.id, id)))[0]!;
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

  const pay = (folioId: string, extra: object = {}) =>
    call(recordPayment, { folioId, method: 'cash', amount: '1000', currency: 'NPR', fxRate: null, reference: null, cardLast4: null, ...extra });
  const refund = (folioId: string, extra: object = {}) =>
    call(refundPayment, { folioId, paymentId: null, method: 'cash', amount: '100', reference: null, reason: 'Guest overpaid', ...extra });
  // Reads as a manager, then puts the caller's session back
  const read = async () => {
    const caller = h.session;
    const c = await ctx();
    h.session = caller;
    return c;
  };
  const balance = async (folioId: string) => (await getFolios(await read(), { folioId }))[0]!.balanceMinor;
  const pgCode = async (p: Promise<unknown>) => {
    try {
      await p;
      return 'ok';
    } catch (e) {
      const err = e as { code?: string; cause?: { code?: string } };
      return err.cause?.code ?? err.code;
    }
  };

  it('records a payment as one payment row and one credit posting', async () => {
    const id = await book();
    const w1 = await windowOf(id);
    await charge(w1, 'FOOD', '1000');

    expect(await pay(w1, { amount: '1243' })).toMatchObject({ ok: true, data: { amountMinor: '124300' } });
    expect(await balance(w1)).toBe('0');

    const [row] = await db().select().from(payment);
    const [posting] = await db().select().from(folioPosting).where(eq(folioPosting.id, row!.postingId));

    expect(row).toMatchObject({ kind: 'payment', method: 'cash', amountMinor: 124300n, currency: 'NPR', originalAmountMinor: null, businessDate: TODAY });
    expect(posting).toMatchObject({ kind: 'payment', amountMinor: -124300n, source: 'payment', sourceRef: row!.id, folioId: w1 });

    const view = (await getFolios(await read(), { folioId: w1 }))[0]!.postings.find(p => p.kind === 'payment')!;

    expect(view.payment).toMatchObject({ id: row!.id, method: 'cash', refundedMinor: '0' });

    // Card needs the last 4, bank a reference; neither can be reversed or moved like a charge
    expect(await pay(w1, { method: 'card_terminal' })).toMatchObject({ ok: false, error: { fieldErrors: { cardLast4: ['required'] } } });
    expect(await pay(w1, { method: 'card_terminal', cardLast4: '4242', reference: 'AUTH 77' })).toMatchObject({ ok: true });
    expect(await pay(w1, { method: 'bank' })).toMatchObject({ ok: false, error: { fieldErrors: { reference: ['required'] } } });
    expect(await pay(w1, { amount: '10.005' })).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['decimals'] } } });
    expect(await charge(w1, 'FOOD', '10.005')).toMatchObject({ ok: false, error: { fieldErrors: { unitPrice: ['decimals'] } } });

    as('user_fom');

    expect(await call(reversePosting, { postingId: posting!.id, reason: 'Mistake' })).toMatchObject({ ok: false, error: { fieldErrors: { postingId: ['kind'] } } });
    expect(await call(transferPostings, { postingIds: [posting!.id], to: { folioId: w1 } })).toMatchObject({ ok: false });
  });

  it('takes foreign cash only with a rate, crediting the converted amount', async () => {
    const w1 = await windowOf(await book());

    expect(await pay(w1, { amount: '100', currency: 'USD' })).toMatchObject({ ok: false, error: { fieldErrors: { fxRate: ['required'] } } });
    expect(await pay(w1, { amount: '100', currency: 'USD', fxRate: '133.25', method: 'bank', reference: 'X' })).toMatchObject({ ok: false, error: { fieldErrors: { currency: ['cash_only'] } } });
    expect(await pay(w1, { amount: '100', fxRate: '1' })).toMatchObject({ ok: false, error: { fieldErrors: { fxRate: ['not_needed'] } } });
    expect(await pay(w1, { amount: '100', currency: 'XYZ', fxRate: '1' })).toMatchObject({ ok: false, error: { fieldErrors: { currency: ['unknown'] } } });
    expect(await pay(w1, { amount: '100.50', currency: 'usd', fxRate: '133.255' })).toMatchObject({ ok: true, data: { amountMinor: '1339213' } });

    const [row] = await db().select().from(payment);

    expect(row).toMatchObject({ amountMinor: 13_392_13n, currency: 'NPR', originalAmountMinor: 100_50n, originalCurrency: 'USD', fxRate: '133.255000' });
    expect(await balance(w1)).toBe('-1339213');
  });

  it('refunds against a payment up to what is left, or from credit; needs payment.refund', async () => {
    const w1 = await windowOf(await book());
    const paid = await pay(w1, { amount: '1000' });

    // Front desk and front office managers take payments; refunds are for accountants and GMs (PRD §3)
    expect(await refund(w1, { paymentId: paid.data.id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');

    expect(await refund(w1, { paymentId: paid.data.id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await refund(w1, { paymentId: paid.data.id, amount: '600' })).toMatchObject({ ok: true, data: { amountMinor: '60000' } });
    expect(await refund(w1, { paymentId: paid.data.id, amount: '500' })).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_payment', '400.00'] } } });
    expect(await refund(w1, { paymentId: paid.data.id, amount: '400', reason: 'x' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await balance(w1)).toBe('-40000');
    // On its own, at most the credit
    expect(await refund(w1, { amount: '400.01' })).toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_credit', '400.00'] } } });
    expect(await refund(w1, { amount: '400' })).toMatchObject({ ok: true });
    expect(await balance(w1)).toBe('0');

    const view = (await getFolios(await read(), { folioId: w1 }))[0]!.postings;

    expect(view.find(p => p.payment?.id === paid.data.id)!.payment!.refundedMinor).toBe('60000');
    expect(view.filter(p => p.kind === 'refund').map(p => p.amountMinor)).toEqual(['60000', '40000']);

    // A payment of another folio isn't refunded here
    as('user_fd');
    const w2 = await windowOf(await book());
    as('user_acc');

    expect(await refund(w2, { paymentId: paid.data.id })).toMatchObject({ ok: false, error: { fieldErrors: { paymentId: ['not_found'] } } });
  });

  it('keeps payments append-only, on the business date, and isolated', async () => {
    const w1 = await windowOf(await book());
    await pay(w1);
    const asApp = (fn: (tx: DbExecutor) => Promise<unknown>) => tenantTransaction(db(), { orgId: ORG }, fn);

    expect(await pgCode(asApp(tx => tx.update(payment).set({ amountMinor: 1n })))).toBe('42501');
    expect(await pgCode(asApp(tx => tx.delete(payment)))).toBe('42501');
    expect(await pgCode(db().update(payment).set({ amountMinor: 1n }))).toBe('SF001');
    expect(await pgCode(db().delete(payment))).toBe('SF001');
    expect(await tenantTransaction(db(), { orgId: 'org_other' }, tx => tx.select().from(payment))).toEqual([]);

    // A closed folio takes no payment
    await db().update(folio).set({ status: 'closed' }).where(eq(folio.id, w1));

    expect(await pay(w1)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('lets a paid-up guest check out', async () => {
    const id = await book(ids.bar, 0, 1);

    expect((await call(checkIn, { reservationId: id, version: (await stay(id)).version, roomId: ids.room101, purposeOfVisit: 'Trekking', arrivedFrom: 'Kathmandu', nextDestination: 'Jomsom', cardSigned: true, idScanKeys: [], roomNotReady: null })).ok).toBe(true);

    const w1 = await windowOf(id);
    await charge(w1, 'LAUNDRY', '500');
    const leave = async () => call(checkOut, { reservationId: id, version: (await stay(id)).version, settleWithBalance: false });

    expect(await leave()).toMatchObject({ ok: false, error: { fieldErrors: { balance: ['621.50'] } } });
    expect((await pay(w1, { amount: '621.50' })).ok).toBe(true);
    expect(await leave()).toMatchObject({ ok: true });
  });
});
