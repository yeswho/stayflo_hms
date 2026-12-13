import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, chargeCode, guest, menuCategory, menuItem, organization, property, ratePlan, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { cancelGuestOrder, placeGuestOrder, verifyGuestStay } from './guest-actions';
import { getGuestSession } from './queries';
import { guestAccessAttempt, kitchenOrder, roomQr } from './schema';

// Guest QR self-ordering (Unit 5.5, FR-20.4, ADR-026): the last-name check and its limits, the signed
// guest cookie and what it is bound to, ordering and cancelling as the guest, and the audit trail.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  jar: new Map<string, string>(),
  ip: '203.0.113.7',
}));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (h.jar.has(name) ? { name, value: h.jar.get(name)! } : undefined),
    set: (name: string, value: string) => h.jar.set(name, value),
  }),
  headers: async () => new Headers({ 'x-forwarded-for': `${h.ip}, 10.0.0.1` }),
}));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const OTHER = 'org_everest';
const TODAY = '2026-12-07';
type Result = { ok: boolean; data?: any; error?: any };
const call = (fn: unknown, args: object) => (fn as (c: object) => Promise<Result>)(args);

describe('guest QR self-ordering (Unit 5.5)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  const verify = (token: string, lastName: string) => call(verifyGuestStay, { token, input: { lastName } });
  const order = (token: string, key = crypto.randomUUID(), items = [{ menuItemId: ids.momo!, quantity: 2, note: 'Less spicy' }]) =>
    call(placeGuestOrder, { token, idempotencyKey: key, input: { items, note: 'Knock softly' } });
  const system = <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(db(), fn);

  beforeAll(async () => {
    h.testDb = await createTestDb();
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 7).toString('base64'));
  });

  beforeEach(async () => {
    h.jar.clear();
    h.ip = '203.0.113.7';
    await h.testDb!.resetDb();
    await system(async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER, name: 'Everest', clerkUpdatedAt: 1 }]);
      const seed = async (orgId: string, slug: string, rooms: string[], lastName: string) => {
        const [p] = await tx.insert(property).values({ orgId, slug, name: slug, currentBusinessDate: TODAY, timezone: 'Asia/Kathmandu' }).returning({ id: property.id });
        const s = { orgId, propertyId: p!.id };
        await seedAccounting(tx, s);
        const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, p!.id), eq(chargeCode.code, 'FOOD')));
        const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
        const made = await tx.insert(room).values(rooms.map(number => ({ ...s, roomTypeId: type!.id, number }))).returning({ id: room.id, number: room.number });
        const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
        const [g] = await tx.insert(guest).values({ orgId, firstName: 'Asha', lastName, nationality: 'NP' }).returning({ id: guest.id });
        for (const r of made) {
          const [res] = await tx.insert(reservation).values({ ...s, confirmationNo: `${slug}-${r.number}`, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2026-12-06', departure: '2026-12-09', adults: 2, status: 'checked_in', source: 'phone', checkedInAt: new Date('2026-12-06T10:00:00Z') }).returning({ id: reservation.id });
          await tx.insert(roomAssignment).values({ ...s, roomId: r.id, kind: 'reservation', reservationId: res!.id, startDate: '2026-12-06', endDate: '2026-12-09' });
          ids[`${slug}${r.number}`] = r.id;
          ids[`res${slug}${r.number}`] = res!.id;
          tokens[`${slug}${r.number}`] = (await tx.select({ token: roomQr.token }).from(roomQr).where(eq(roomQr.roomId, r.id)))[0]!.token;
        }
        const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains' }).returning({ id: menuCategory.id });
        const [momo] = await tx.insert(menuItem).values({ ...s, categoryId: mains!.id, name: 'Chicken momo', chargeCodeId: food!.id, priceMinor: 45000n, currency: 'NPR' }).returning({ id: menuItem.id });
        ids[`${slug}`] = p!.id;
        return momo!.id;
      };
      ids.momo = await seed(ORG, 'pokhara', ['101', '102', '103'], 'Gürung');
      ids.otherMomo = await seed(OTHER, 'everest', ['1'], 'Sherpa');
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('confirms the stay with the last name, whatever its case, accents or spacing, and audits it as the guest', async () => {
    expect((await verify(tokens.pokhara101!, 'Sharma')).error).toMatchObject({ code: 'VALIDATION_ERROR', fieldErrors: { lastName: ['mismatch'] } });
    expect(h.jar.size).toBe(0);
    expect(await getGuestSession(tokens.pokhara101!)).toEqual({ verified: false, orders: [] });

    expect(await verify(tokens.pokhara101!, '  gurung ')).toMatchObject({ ok: true });
    expect(h.jar.get('stayflo_guest')).toMatch(new RegExp(`^${ids.respokhara101}\\.\\d+\\.[\\w-]+$`));
    expect((await getGuestSession(tokens.pokhara101!))!.verified).toBe(true);

    const rows = await system(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'guest.verified')));

    expect(rows).toMatchObject([{ orgId: ORG, actorType: 'guest', actorUserId: `guest:${ids.respokhara101}`, entityId: ids.respokhara101, after: { room: '101' } }]);

    const attempts = await system(tx => tx.select({ ok: guestAccessAttempt.ok, ipHash: guestAccessAttempt.ipHash }).from(guestAccessAttempt));

    expect(attempts.map(a => a.ok).sort()).toEqual([false, true]);
    expect(attempts[0]!.ipHash).not.toContain('203.0.113.7');
  });

  it('locks a room after five wrong names, even for the right one, and opens again once the window passes', async () => {
    for (let i = 0; i < 5; i++) {
      expect((await verify(tokens.pokhara101!, `Wrong ${i}`)).error.code).toBe('VALIDATION_ERROR');
    }

    const locked = await verify(tokens.pokhara101!, 'Gurung');

    expect(locked.error).toMatchObject({ code: 'RATE_LIMITED', fieldErrors: { retryAfter: [expect.stringMatching(/^\d+$/)] } });
    expect(Number(locked.error.fieldErrors.retryAfter[0])).toBeGreaterThan(14 * 60);
    expect(h.jar.size).toBe(0);
    // Another room is not affected
    expect(await verify(tokens.pokhara102!, 'Gurung')).toMatchObject({ ok: true });

    await system(tx => tx.update(guestAccessAttempt).set({ createdAt: sql`now() - interval '16 minutes'` }));

    expect(await verify(tokens.pokhara101!, 'Gurung')).toMatchObject({ ok: true });
  });

  it('locks an address that keeps guessing across rooms, and only that address', async () => {
    await verify(tokens.pokhara101!, 'Wrong');
    const [first] = await system(tx => tx.select().from(guestAccessAttempt));
    // 19 more wrong names from the same address, spread over rooms so no single room is locked
    await system(tx => tx.insert(guestAccessAttempt).values(Array.from({ length: 19 }, () => ({ ...first!, id: undefined, roomId: ids.pokhara103! }))));

    expect((await verify(tokens.pokhara102!, 'Gurung')).error.code).toBe('RATE_LIMITED');

    h.ip = '198.51.100.20';

    expect(await verify(tokens.pokhara102!, 'Gurung')).toMatchObject({ ok: true });
  });

  it('places an order as the guest once verified, once per submission, and counts it', async () => {
    expect((await order(tokens.pokhara101!)).error).toMatchObject({ code: 'UNAUTHENTICATED' });

    await verify(tokens.pokhara101!, 'Gurung');
    const key = crypto.randomUUID();
    const first = await order(tokens.pokhara101!, key);
    const retry = await order(tokens.pokhara101!, key);

    expect(first).toEqual({ ok: true, data: { id: expect.any(String), kotNo: 1 } });
    expect(retry).toEqual(first);

    const orders = await system(tx => tx.select().from(kitchenOrder));

    expect(orders).toMatchObject([{ source: 'guest_qr', placedBy: `guest:${ids.respokhara101}`, reservationId: ids.respokhara101, roomId: ids.pokhara101, note: 'Knock softly', status: 'placed' }]);

    const [audit] = await system(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'kitchen_order.placed')));

    expect(audit).toMatchObject({ actorType: 'guest', actorUserId: `guest:${ids.respokhara101}`, propertyId: ids.pokhara, after: { kotNo: 1, room: '101', total: '900.00' } });

    const session = await getGuestSession(tokens.pokhara101!);

    expect(session!.orders).toMatchObject([{ kotNo: 1, status: 'placed', totalMinor: '90000', items: [{ name: 'Chicken momo', quantity: 2 }] }]);
  });

  it('refuses a sold-out dish and an eleventh order in an hour', async () => {
    await verify(tokens.pokhara101!, 'Gurung');
    await system(tx => tx.update(menuItem).set({ isAvailable: false }).where(eq(menuItem.id, ids.momo!)));

    expect((await order(tokens.pokhara101!)).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { unavailable: [ids.momo] } });

    await system(tx => tx.update(menuItem).set({ isAvailable: true }).where(eq(menuItem.id, ids.momo!)));

    for (let i = 0; i < 10; i++) {
      expect((await order(tokens.pokhara101!)).ok).toBe(true);
    }

    expect((await order(tokens.pokhara101!)).error.code).toBe('RATE_LIMITED');
    expect(await system(tx => tx.select({ id: kitchenOrder.id }).from(kitchenOrder))).toHaveLength(10);
  });

  it('takes no orders while the hotel group is suspended', async () => {
    await verify(tokens.pokhara101!, 'Gurung');
    const [prop] = await system(tx => tx.select({ orgId: property.orgId }).from(property).where(eq(property.id, ids.pokhara!)));
    await system(tx => tx.update(organization).set({ status: 'suspended' }).where(eq(organization.id, prop!.orgId)));

    expect((await order(tokens.pokhara101!)).error).toMatchObject({ code: 'TENANT_SUSPENDED' });
    expect(await system(tx => tx.select({ id: kitchenOrder.id }).from(kitchenOrder))).toHaveLength(0);
  });

  it('ignores the cookie for another room, another hotel, a replaced code or a stay that has ended', async () => {
    await verify(tokens.pokhara101!, 'Gurung');

    expect((await order(tokens.pokhara102!)).error.code).toBe('UNAUTHENTICATED');
    expect((await order(tokens.everest1!, undefined, [{ menuItemId: ids.otherMomo!, quantity: 1, note: '' }])).error.code).toBe('UNAUTHENTICATED');
    // Someone else's name in another hotel doesn't match, and its cookie can't be forged from this one
    expect((await verify(tokens.everest1!, 'Gurung')).error.fieldErrors).toEqual({ lastName: ['mismatch'] });

    const [, expires, mac] = h.jar.get('stayflo_guest')!.split('.');
    h.jar.set('stayflo_guest', `${ids.reseverest1}.${expires}.${mac}`);

    expect((await order(tokens.everest1!, undefined, [{ menuItemId: ids.otherMomo!, quantity: 1, note: '' }])).error.code).toBe('UNAUTHENTICATED');

    // A replaced code: the old one is unknown, and the cookie doesn't carry over to the new one
    await verify(tokens.pokhara101!, 'Gurung');
    const fresh = 'B'.repeat(43);
    await system(tx => tx.update(roomQr).set({ token: fresh }).where(eq(roomQr.roomId, ids.pokhara101!)));

    expect((await order(tokens.pokhara101!)).error.code).toBe('NOT_FOUND');
    expect((await order(fresh)).error.code).toBe('UNAUTHENTICATED');

    // Checked out
    await verify(tokens.pokhara102!, 'Gurung');
    await system(tx => tx.update(reservation).set({ status: 'checked_out', checkedOutAt: new Date() }).where(eq(reservation.id, ids.respokhara102!)));

    expect((await order(tokens.pokhara102!)).error.code).toBe('NOT_FOUND');
    expect(await getGuestSession(tokens.pokhara102!)).toBeNull();
  });

  it('lets the guest cancel their own order only while the kitchen hasn\'t started it', async () => {
    await verify(tokens.pokhara101!, 'Gurung');
    const waiting = (await order(tokens.pokhara101!)).data.id;
    const started = (await order(tokens.pokhara101!)).data.id;
    await system(tx => tx.update(kitchenOrder).set({ status: 'preparing', preparingAt: new Date() }).where(eq(kitchenOrder.id, started)));

    expect(await call(cancelGuestOrder, { token: tokens.pokhara101!, input: { orderId: waiting } })).toEqual({ ok: true, data: { id: waiting } });
    expect((await call(cancelGuestOrder, { token: tokens.pokhara101!, input: { orderId: started } })).error.code).toBe('CONFLICT');

    // Another room's order, even with a valid session for this one
    await verify(tokens.pokhara102!, 'Gurung');
    const theirs = (await order(tokens.pokhara102!)).data.id;
    await verify(tokens.pokhara101!, 'Gurung');

    expect((await call(cancelGuestOrder, { token: tokens.pokhara101!, input: { orderId: theirs } })).error.code).toBe('CONFLICT');

    const rows = await system(tx => tx.select({ id: kitchenOrder.id, status: kitchenOrder.status, cancelledBy: kitchenOrder.cancelledBy }).from(kitchenOrder));

    expect(rows.find(r => r.id === waiting)).toMatchObject({ status: 'cancelled', cancelledBy: `guest:${ids.respokhara101}` });
    expect(rows.find(r => r.id === theirs)!.status).toBe('placed');

    const [audit] = await system(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'kitchen_order.cancelled')));

    expect(audit).toMatchObject({ actorType: 'guest', entityId: waiting });
    expect((await getGuestSession(tokens.pokhara101!))!.orders.find(o => o.id === waiting)).toMatchObject({ status: 'cancelled', cancelReason: null });
  });
});
