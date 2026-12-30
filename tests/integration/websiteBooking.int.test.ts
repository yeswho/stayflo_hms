import type { TestDb } from '@tests/support/db';
import type { EmailMessage, EmailProvider } from '@/features/notifications/providers/types';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookingHoldExpired, bookingRefund, paymentSettled } from '@/features/booking';
import { cancelWebsiteBooking, checkWebsitePayment, payWebsiteBooking, startWebsiteBooking } from '@/features/booking/guest-actions';
import { bookingToken } from '@/features/booking/link';
import { getBookingByLink, getCheckoutOffer } from '@/features/booking/queries';
import { sendBookingEmail } from '@/features/notifications';
import { setEmailProvider } from '@/features/notifications/providers';
import { fakePaymentAnswer, settleIntent } from '@/features/payments';
import { auditLog, emailLog, folio, guest, organization, orgMember, outbox, payment, paymentGateway, paymentIntent, property, propertyMember, ratePlan, ratePrice, reservation, roomType, roomTypeInventory, website } from '@/models/Schema';
import { setRateLimitStore } from '@/server/rateLimit';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays, dateInTimeZone } from '@/utils/BusinessDate';

// Booking on the hotel's website (Unit 10.3, FR-22.3): checkout holds the room (the OTAs hear at once), the
// payment confirms it, an unpaid hold gives the room back, a payment after that books it again or is refunded,
// the guest cancels within the policy through their signed link, and each email is sent once.

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9' }) }));
vi.mock('@/libs/WorkerEnv', () => ({ loadWorkerEnv: () => ({ SITE_DOMAIN: 'localhost:3000', EMAIL_PROVIDER: 'log', EMAIL_FROM: 'StayFlo <bookings@stayflo.test>' }) }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_fewa';
// The real date at the hotel, not a fixed one: free-cancellation deadlines are checked against the clock,
// so a fixed date stops working once the stay it books is no longer days ahead
const TODAY = dateInTimeZone(new Date(), 'Asia/Kathmandu');
const SLUG = 'fewa';

const db = () => h.testDb!.db;

describe('Website booking (Unit 10.3)', () => {
  const ids = { fewa: '', dlx: '', web: '', flex: '' };
  const sent: EmailMessage[] = [];
  const provider: EmailProvider = { name: 'log', send: async (message) => {
    sent.push(message);
    return { id: `msg_${sent.length}` };
  } };

  const stay = (extra: object = {}) => ({ roomTypeId: ids.dlx, ratePlanId: ids.web, arrival: addDays(TODAY, 3), departure: addDays(TODAY, 5), adults: 2, children: 0, ...extra });
  const details = (extra: object = {}) => ({ stay: stay(), firstName: 'Asha', lastName: 'Gurung', email: 'Asha@Example.com', phone: '+977 9800000000', requests: '', payment: 'fake', language: 'ne', accept: true, ...extra });
  const book = async (extra: object = {}) => {
    const result = await startWebsiteBooking({ token: SLUG, input: details(extra), idempotencyKey: crypto.randomUUID() });
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    const [row] = await db().select().from(reservation).where(eq(reservation.confirmationNo, result.data.confirmationNo));
    return { ...result.data, row: row! };
  };
  const sold = async () => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(and(eq(roomTypeInventory.roomTypeId, ids.dlx), eq(roomTypeInventory.stayDate, addDays(TODAY, 3)))))[0]!.sold;
  const topics = async (topic: string) => db().select().from(outbox).where(eq(outbox.topic, topic));
  const linkOf = (reservationId: string) => `${SLUG}/${bookingToken({ orgId: ORG, propertyId: ids.fewa }, reservationId)}`;
  const intentOf = async (reservationId: string) => (await db()
    .select({ id: paymentIntent.id, ref: paymentIntent.providerRef, status: paymentIntent.status })
    .from(paymentIntent)
    .innerJoin(folio, eq(folio.id, paymentIntent.folioId))
    .where(eq(folio.reservationId, reservationId)))[0]!;
  /** Runs a job handler as the worker does: in one tenant transaction. */
  const job = <P>(handler: JobHandler<P>, payload: P) => tenantTransaction(db(), { orgId: ORG }, tx => handler({ tx, orgId: ORG, payload, jobId: 'j', attempt: 1 } as never));
  const pay = async (reservationId: string) => {
    const intent = await intentOf(reservationId);
    fakePaymentAnswer(intent.ref!, 'paid');
    return intent;
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    sent.length = 0;
    const hits = new Map<string, number>();
    setRateLimitStore({ hit: async (key: string) => {
      hits.set(key, (hits.get(key) ?? 0) + 1);
      return hits.get(key)!;
    } });
    setEmailProvider(provider);
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    vi.stubEnv('PAYMENTS_FAKE', '1');
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Fewa Hotels', clerkUpdatedAt: 0 });
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_gm', email: 'gm@fewa.example', clerkRole: 'org:member', clerkMembershipId: 'm1', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      const [fewa] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Fewa Lakeside', currentBusinessDate: TODAY, address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski' } }).returning({ id: property.id });
      ids.fewa = fewa!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.fewa, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_gm' });
      const [dlx] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.fewa, code: 'DLX', name: 'Deluxe lake view', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 }).returning({ id: roomType.id });
      ids.dlx = dlx!.id;
      const plans = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId: ids.fewa, code: 'WEB', name: 'Web rate', cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } }, bookableOnline: true, taxInclusive: true },
        { orgId: ORG, propertyId: ids.fewa, code: 'FLEX', name: 'Desk rate', cancellationPolicy: { type: 'non_refundable' }, bookableOnline: false, taxInclusive: true },
      ]).returning({ id: ratePlan.id, code: ratePlan.code });
      ids.web = plans.find(p => p.code === 'WEB')!.id;
      ids.flex = plans.find(p => p.code === 'FLEX')!.id;
      const nights = Array.from({ length: 10 }, (_, i) => addDays(TODAY, i));
      await tx.insert(roomTypeInventory).values(nights.map(stayDate => ({ orgId: ORG, propertyId: ids.fewa, roomTypeId: ids.dlx, stayDate, physical: 1 })));
      await tx.insert(ratePrice).values(nights.flatMap(stayDate => [
        { orgId: ORG, propertyId: ids.fewa, ratePlanId: ids.web, roomTypeId: ids.dlx, stayDate, amountMinor: 5_000_00n },
        { orgId: ORG, propertyId: ids.fewa, ratePlanId: ids.flex, roomTypeId: ids.dlx, stayDate, amountMinor: 6_000_00n },
      ]));
      await tx.insert(website).values({ orgId: ORG, propertyId: ids.fewa, slug: SLUG, published: true, publishedAt: new Date(), publishedTemplate: 'classic', publishedContent: { version: 1, contact: { phone: '', email: 'desk@fewa.example' } }, content: {}, updatedBy: 'user_gm' });
      await tx.insert(paymentGateway).values({ orgId: ORG, propertyId: ids.fewa, provider: 'fake', enabled: true, updatedBy: 'user_gm' });
    });
  });

  afterAll(async () => {
    setEmailProvider(null);
    setRateLimitStore(null);
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('prices the checkout as the search does, with the policy and the ways to pay', async () => {
    const offer = await getCheckoutOffer(SLUG, stay());

    expect(offer).toMatchObject({ ok: true, roomName: 'Deluxe lake view', planName: 'Web rate', totalMinor: '1000000', payment: ['fake'], feeAfterMinor: '500000' });
    expect(offer!.ok && offer!.freeUntil).toBeTruthy();
    // A plan not sold online, or another site, offers nothing
    expect(await getCheckoutOffer(SLUG, stay({ ratePlanId: ids.flex }))).toEqual({ ok: false, reason: 'unavailable' });
    expect(await getCheckoutOffer('nowhere', stay())).toBeNull();
  });

  it('holds the room at checkout: sold at once, the OTAs told, the hold set to end, the guest sent to pay', async () => {
    const booked = await book();

    expect(booked.next).toMatch(/^http:\/\/localhost:3000\/api\/payments\/fake\/fake_[0-9a-f]{32}$/);
    expect(booked.row).toMatchObject({ source: 'direct', status: 'confirmed', guarantee: 'none', contactLanguage: 'ne' });
    expect(booked.row.holdExpiresAt!.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(await sold()).toBe(1);
    expect(await topics('ari.changed')).toHaveLength(1);

    const [expiry] = await topics('booking.hold_expired');

    expect(expiry!.availableAt.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    // No confirmation while held
    expect(await topics('notification.email')).toHaveLength(0);

    // The guest got a profile, matched again by email and last name next time
    const [profile] = await db().select().from(guest);

    expect(profile).toMatchObject({ firstName: 'Asha', lastName: 'Gurung', email: 'asha@example.com' });

    const audit = await db().select({ action: auditLog.action, actorType: auditLog.actorType, actor: auditLog.actorUserId }).from(auditLog);

    expect(audit).toEqual(expect.arrayContaining([
      { action: 'reservation.create', actorType: 'guest', actor: 'guest:web' },
      { action: 'website.booking', actorType: 'guest', actor: 'guest:web' },
    ]));
  });

  it('refuses a way of paying the site doesn\'t offer, and a sold-out stay', async () => {
    const hotel = await startWebsiteBooking({ token: SLUG, input: details({ payment: 'hotel' }), idempotencyKey: crypto.randomUUID() });

    expect(hotel).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { payment: ['unavailable'] } } });

    await book();
    const second = await startWebsiteBooking({ token: SLUG, input: details(), idempotencyKey: crypto.randomUUID() });

    expect(second.ok).toBe(false);
    expect(await db().select().from(reservation)).toHaveLength(1);
  });

  it('confirms the hold when the payment arrives, and sends one email in the guest\'s language', async () => {
    const booked = await book();
    await pay(booked.row.id);
    const checked = await checkWebsitePayment({ token: linkOf(booked.row.id), input: {} });

    expect(checked).toEqual({ ok: true, data: { paid: true, confirmed: true } });

    const [row] = await db().select().from(reservation).where(eq(reservation.id, booked.row.id));

    expect(row).toMatchObject({ holdExpiresAt: null, guarantee: 'deposit', status: 'confirmed' });

    const [paid] = await db().select().from(payment);

    expect(paid).toMatchObject({ kind: 'payment', amountMinor: 1_000_000n, method: 'other' });

    const [email] = await topics('notification.email');

    expect(email!.payload).toMatchObject({ kind: 'booking_confirmed', reservationId: booked.row.id });

    const payload = email!.payload as never;

    expect(await job(sendBookingEmail, payload)).toMatchObject({ sent: true });
    // A second delivery of the same job sends nothing
    expect(await job(sendBookingEmail, payload)).toEqual({ skipped: 'already_sent' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'asha@example.com', replyTo: 'desk@fewa.example', subject: expect.stringContaining('पक्का') });
    expect(sent[0]!.html).toContain(`http://fewa.localhost:3000/ne/booking/${booked.row.id}_`);
    expect(await db().select().from(emailLog)).toHaveLength(1);

    // The hold's end then finds nothing to do
    expect(await job(bookingHoldExpired, { propertyId: ids.fewa, reservationId: booked.row.id })).toMatchObject({ outcome: 'not_held' });
  });

  it('gives the room back when the hold ends unpaid', async () => {
    const booked = await book();
    await db().update(reservation).set({ holdExpiresAt: new Date(Date.now() - 1_000) }).where(eq(reservation.id, booked.row.id));

    expect(await job(bookingHoldExpired, { propertyId: ids.fewa, reservationId: booked.row.id })).toMatchObject({ outcome: 'released' });

    const [row] = await db().select().from(reservation).where(eq(reservation.id, booked.row.id));

    expect(row).toMatchObject({ status: 'cancelled', cancellationFeeMinor: 0n });
    expect(await sold()).toBe(0);
    expect(await topics('ari.changed')).toHaveLength(2);
    expect((await getBookingByLink(SLUG, linkOf(booked.row.id).split('/')[1]!))!.status).toBe('released');
  });

  it('books a released hold again when its payment arrives late and the room is still free', async () => {
    const booked = await book();
    await db().update(reservation).set({ holdExpiresAt: new Date(Date.now() - 1_000) }).where(eq(reservation.id, booked.row.id));
    await job(bookingHoldExpired, { propertyId: ids.fewa, reservationId: booked.row.id });
    const intent = await pay(booked.row.id);
    await tenantTransaction(db(), { orgId: ORG }, tx => settleIntent(tx, { orgId: ORG }, intent.id));

    expect(await job(paymentSettled, { propertyId: ids.fewa, intentId: intent.id, status: 'succeeded' })).toMatchObject({ outcome: 'rebooked' });

    const [row] = await db().select().from(reservation).where(eq(reservation.id, booked.row.id));

    expect(row).toMatchObject({ status: 'confirmed', holdExpiresAt: null, cancelReason: null });
    expect(await sold()).toBe(1);
    expect(await topics('notification.email')).toHaveLength(1);
  });

  it('refunds a late payment when the room has gone meanwhile', async () => {
    const booked = await book();
    await db().update(reservation).set({ holdExpiresAt: new Date(Date.now() - 1_000) }).where(eq(reservation.id, booked.row.id));
    await job(bookingHoldExpired, { propertyId: ids.fewa, reservationId: booked.row.id });
    // Someone else books the last room
    await book({ email: 'other@example.com', lastName: 'Rai' });
    const intent = await pay(booked.row.id);
    await tenantTransaction(db(), { orgId: ORG }, tx => settleIntent(tx, { orgId: ORG }, intent.id));

    expect(await job(paymentSettled, { propertyId: ids.fewa, intentId: intent.id, status: 'succeeded' })).toMatchObject({ outcome: 'refunding' });

    const [refund] = await topics('booking.refund');

    expect(refund!.payload).toMatchObject({ reservationId: booked.row.id, reason: 'hold_lost' });
    expect(await job(bookingRefund, refund!.payload as never)).toMatchObject({ needsPerson: false, leftMinor: '0' });

    const rows = await db().select({ kind: payment.kind, amountMinor: payment.amountMinor }).from(payment).innerJoin(folio, eq(folio.id, payment.folioId)).where(eq(folio.reservationId, booked.row.id));

    expect(rows).toEqual(expect.arrayContaining([{ kind: 'payment', amountMinor: 1_000_000n }, { kind: 'refund', amountMinor: 1_000_000n }]));
    // Refunding again finds nothing left
    expect(await job(bookingRefund, refund!.payload as never)).toMatchObject({ refunded: [] });
  });

  it('lets the guest cancel through the link within the policy, refunding what was paid', async () => {
    const booked = await book();
    await pay(booked.row.id);
    await checkWebsitePayment({ token: linkOf(booked.row.id), input: {} });
    const view = (await getBookingByLink(SLUG, linkOf(booked.row.id).split('/')[1]!))!;

    expect(view).toMatchObject({ status: 'confirmed', paidMinor: '1000000', cancel: { feeMinor: '0' } });

    const stale = await cancelWebsiteBooking({ token: linkOf(booked.row.id), input: { version: view.version - 1 } });

    expect(stale).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });

    const cancelled = await cancelWebsiteBooking({ token: linkOf(booked.row.id), input: { version: view.version } });

    expect(cancelled).toEqual({ ok: true, data: { status: 'cancelled', feeMinor: '0' } });
    expect(await sold()).toBe(0);

    const [refund] = await topics('booking.refund');

    expect(await job(bookingRefund, refund!.payload as never)).toMatchObject({ refunded: [expect.any(String)] });

    const [email] = (await topics('notification.email')).filter(row => (row.payload as { kind: string }).kind === 'booking_cancelled');

    expect(email).toBeDefined();
  });

  it('cancels a held booking for free, and a late payment for it is refunded, not re-booked', async () => {
    const booked = await book();
    const view = (await getBookingByLink(SLUG, linkOf(booked.row.id).split('/')[1]!))!;

    expect(view).toMatchObject({ status: 'held', cancel: { feeMinor: '0' }, payment: { provider: 'fake' } });
    expect(await cancelWebsiteBooking({ token: linkOf(booked.row.id), input: { version: view.version } })).toEqual({ ok: true, data: { status: 'released', feeMinor: '0' } });

    const intent = await pay(booked.row.id);
    await tenantTransaction(db(), { orgId: ORG }, tx => settleIntent(tx, { orgId: ORG }, intent.id));

    expect(await job(paymentSettled, { propertyId: ids.fewa, intentId: intent.id, status: 'succeeded' })).toMatchObject({ outcome: 'refunding' });
    expect((await getBookingByLink(SLUG, linkOf(booked.row.id).split('/')[1]!))!.status).toBe('cancelled');
  });

  it('starts a new payment for a held booking, and none once it is paid', async () => {
    const booked = await book();
    const again = await payWebsiteBooking({ token: linkOf(booked.row.id), input: { payment: 'fake' } });

    expect(again).toMatchObject({ ok: true, data: { next: expect.stringContaining('/api/payments/fake/') } });

    await pay(booked.row.id);
    await checkWebsitePayment({ token: linkOf(booked.row.id), input: {} });

    expect(await payWebsiteBooking({ token: linkOf(booked.row.id), input: { payment: 'fake' } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('confirms at once when the guest pays at the hotel', async () => {
    await db().update(website).set({ payAtHotel: true });
    const booked = await book({ payment: 'hotel' });

    expect(booked.next).toBe(`http://fewa.localhost:3000/ne/booking/${linkOf(booked.row.id).split('/')[1]}`);
    expect(booked.row).toMatchObject({ holdExpiresAt: null, status: 'confirmed' });
    expect(await topics('booking.hold_expired')).toHaveLength(0);
    expect(await topics('notification.email')).toHaveLength(1);
  });

  it('accepts only a link signed for this booking and this site', async () => {
    const booked = await book();
    const link = linkOf(booked.row.id).split('/')[1]!;

    expect(await getBookingByLink(SLUG, link)).not.toBeNull();
    expect(await getBookingByLink(SLUG, `${link.slice(0, -2)}xx`)).toBeNull();
    expect(await getBookingByLink(SLUG, link.replace(booked.row.id, crypto.randomUUID()))).toBeNull();
    expect(await cancelWebsiteBooking({ token: `${SLUG}/${link.slice(0, -2)}xx`, input: { version: 1 } })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('limits checkouts per address', async () => {
    const tries = await Promise.all(Array.from({ length: 11 }, () => startWebsiteBooking({ token: SLUG, input: details({ payment: 'hotel' }), idempotencyKey: crypto.randomUUID() })));

    expect(tries.at(-1)).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } });
  });

  it('emails the general managers once when a refund needs a person', async () => {
    const notice = { propertyId: ids.fewa, kind: 'booking_refund_due' as const, audience: 'general_manager' as const, refId: crypto.randomUUID(), since: new Date().toISOString(), detail: { confirmationNo: 'FL-1', amount: '100.00', currency: 'NPR' } };
    const { notify } = await import('@/features/notifications');

    expect(await job(notify, notice)).toMatchObject({ recipients: 1, sent: 1 });
    expect(await job(notify, notice)).toMatchObject({ recipients: 1, sent: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'gm@fewa.example', subject: 'Fewa Lakeside: refund a cancelled website booking (FL-1)' });
  });
});
