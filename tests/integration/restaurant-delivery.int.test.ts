import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { reversePosting, transferPostings } from '@/features/folio/actions';
import { getFolios } from '@/features/folio/queries';
import { checkOut } from '@/features/frontdesk/actions';
import { issueInvoice } from '@/features/invoicing/actions';
import { loadInvoiceDocument } from '@/features/invoicing/service/document';
import { acknowledgePrechecks } from '@/features/night-audit/actions';
import { loadPrechecks } from '@/features/night-audit/service/prechecks';
import { pruneGuestAttempts } from '@/features/restaurant';
import { deliverKitchenOrder, markKitchenOrderReady, placeKitchenOrder, startKitchenOrder } from '@/features/restaurant/actions';
import { auditLog, businessDay, chargeCode, folio, folioPosting, guest, guestAccessAttempt, kitchenOrder, kitchenOrderItem, menuCategory, menuItem, organization, orgMember, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType, routingRule } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';

// Waiter delivery and folio billing (Unit 5.7, FR-20.6, FR-20.7): delivering posts one charge per charge
// code to the stay's folio with taxes and routing, exactly once, in the delivery's own transaction; the
// night audit lists undelivered orders; old guest attempts are pruned.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
type Result = { ok: boolean; data?: any; error?: any };

describe('waiter delivery and billing (Unit 5.7)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object, idempotencyKey: string = crypto.randomUUID()) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey, input });

  const sys = <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(db(), fn);

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await sys(async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      const users = ['user_fd', 'user_waiter', 'user_chef', 'user_fom', 'user_na'];
      await tx.insert(orgMember).values(users.map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { ...s, userId: 'user_waiter', role: 'waiter', grantedBy: 'x' },
        { ...s, userId: 'user_chef', role: 'kitchen_staff', grantedBy: 'x' },
        { ...s, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { ...s, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const codes = await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode);
      ids.FOOD = codes.find(c => c.code === 'FOOD')!.id;
      ids.BEV = codes.find(c => c.code === 'BEV')!.id;

      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const rooms = await tx.insert(room).values(['101', '102'].map(number => ({ ...s, roomTypeId: type!.id, number }))).returning({ id: room.id, number: room.number });
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const book = async (no: string, roomNo: string, status: 'confirmed' | 'checked_in') => {
        const [row] = await tx.insert(reservation).values({ ...s, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2026-12-06', departure: '2026-12-09', adults: 2, status, source: 'phone', ...(status === 'checked_in' && { checkedInAt: new Date('2026-12-06T10:00:00Z') }) }).returning({ id: reservation.id });
        await tx.insert(roomAssignment).values({ ...s, roomId: rooms.find(r => r.number === roomNo)!.id, kind: 'reservation', reservationId: row!.id, startDate: '2026-12-06', endDate: '2026-12-09' });
        await tx.insert(folio).values({ ...s, reservationId: row!.id, payeeName: 'Asha Gurung' });
        return row!.id;
      };
      ids.inHouse = await book('R-1', '101', 'checked_in');
      ids.notArrived = await book('R-2', '102', 'confirmed');

      const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains' }).returning({ id: menuCategory.id });
      const dish = { ...s, categoryId: mains!.id, currency: 'NPR' };
      const items = await tx.insert(menuItem).values([
        { ...dish, name: 'Chicken momo', chargeCodeId: ids.FOOD, priceMinor: 45000n },
        { ...dish, name: 'Masala tea', chargeCodeId: ids.BEV, priceMinor: 12000n },
        { ...dish, name: 'Thakali set', chargeCodeId: ids.FOOD, priceMinor: 100000n },
      ]).returning({ id: menuItem.id, name: menuItem.name });
      ids.momo = items[0]!.id;
      ids.tea = items[1]!.id;
      ids.thali = items[2]!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  /** An order cooked and waiting for the waiter. */
  const readyOrder = async (items: { menuItemId: string; quantity: number }[] = [{ menuItemId: ids.momo!, quantity: 2 }, { menuItemId: ids.tea!, quantity: 1 }]) => {
    as('user_fd');
    const placed = await call(placeKitchenOrder, { reservationId: ids.inHouse, items, note: '' });
    as('user_chef');
    await call(startKitchenOrder, { orderId: placed.data.id });
    await call(markKitchenOrderReady, { orderId: placed.data.id });
    as('user_waiter');
    return placed.data as { id: string; kotNo: number };
  };
  const deliver = (orderId: string) => call(deliverKitchenOrder, { orderId });
  const postings = () => sys(tx => tx.select().from(folioPosting).orderBy(folioPosting.createdAt, folioPosting.kind));

  it('posts one charge per charge code with its taxes to window 1, ties the lines to them, and audits the delivery', async () => {
    const order = await readyOrder();

    const result = await deliver(order.id);

    expect(result).toMatchObject({ ok: true, data: { id: order.id, status: 'delivered' } });

    const lines = await postings();
    const charges = lines.filter(line => line.kind === 'charge');

    expect(charges).toHaveLength(2);

    const food = charges.find(c => c.chargeCodeId === ids.FOOD)!;
    const bev = charges.find(c => c.chargeCodeId === ids.BEV)!;

    expect(food).toMatchObject({ amountMinor: 90000n, quantity: 1, source: 'restaurant', sourceRef: `kot:${order.id}:${ids.FOOD}`, businessDate: TODAY, createdBy: 'user_waiter', description: expect.stringMatching(/^KOT 1 · /) });
    expect(bev).toMatchObject({ amountMinor: 12000n, sourceRef: `kot:${order.id}:${ids.BEV}` });
    // Service charge 10 % then VAT 13 % on price + service charge, as separate lines under each charge
    expect(lines.filter(l => l.parentPostingId === food.id).map(l => l.amountMinor).sort((a, b) => (a < b ? -1 : 1))).toEqual([9000n, 12870n]);

    const [window1] = await sys(tx => tx.select({ id: folio.id }).from(folio).where(and(eq(folio.reservationId, ids.inHouse!), eq(folio.windowNo, 1))));

    expect(new Set(lines.map(l => l.folioId))).toEqual(new Set([window1!.id]));

    const items = await sys(tx => tx.select({ chargeCodeId: kitchenOrderItem.chargeCodeId, postingId: kitchenOrderItem.postingId }).from(kitchenOrderItem));

    expect(items.map(i => i.postingId === (i.chargeCodeId === ids.FOOD ? food.id : bev.id))).toEqual([true, true]);

    const [row] = await sys(tx => tx.select().from(kitchenOrder).where(eq(kitchenOrder.id, order.id)));

    expect(row).toMatchObject({ status: 'delivered', deliveredBy: 'user_waiter', deliveredAt: expect.any(Date) });

    const [audit] = await sys(tx => tx.select().from(auditLog).where(eq(auditLog.action, 'kitchen_order.delivered')));

    expect(audit).toMatchObject({ actorUserId: 'user_waiter', entityId: order.id, after: { kotNo: 1, status: 'delivered', postings: [expect.objectContaining({ windowNo: 1 }), expect.objectContaining({ windowNo: 1 })] } });
    expect(result.data.totalMinor).toBe(String(lines.reduce((sum, l) => sum + l.amountMinor, 0n)));
  });

  it('bills FOOD 1,000 as 1,000 / 100 / 143', async () => {
    const order = await readyOrder([{ menuItemId: ids.thali!, quantity: 1 }]);

    await deliver(order.id);

    const lines = await postings();

    expect(lines.map(l => [l.kind, l.amountMinor])).toEqual(expect.arrayContaining([['charge', 100000n], ['tax', 10000n], ['tax', 14300n]]));
    expect(lines).toHaveLength(3);
  });

  it('posts once when two waiters deliver at once, and refuses an order that isn\'t ready', async () => {
    const order = await readyOrder();

    const [a, b] = await Promise.all([deliver(order.id), deliver(order.id)]);

    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect([a, b].find(r => !r.ok)!.error).toMatchObject({ code: 'CONFLICT', fieldErrors: { status: ['delivered'] } });
    expect((await postings()).filter(l => l.kind === 'charge')).toHaveLength(2);

    as('user_fd');
    const fresh = await call(placeKitchenOrder, { reservationId: ids.inHouse, items: [{ menuItemId: ids.tea, quantity: 1 }], note: '' });
    as('user_waiter');

    expect((await deliver(fresh.data.id)).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { status: ['placed'] } });
  });

  it('follows routing rules: food to window 2, drinks stay on window 1', async () => {
    const window2 = await sys(async (tx) => {
      const [w] = await tx.insert(folio).values({ orgId: ORG, propertyId: ids.pokhara!, reservationId: ids.inHouse!, windowNo: 2, payeeName: 'Company' }).returning({ id: folio.id });
      await tx.insert(routingRule).values({ orgId: ORG, propertyId: ids.pokhara!, reservationId: ids.inHouse!, targetFolioId: w!.id, matchChargeCodeId: ids.FOOD!, createdBy: 'x' });
      return w!.id;
    });
    const order = await readyOrder();

    await deliver(order.id);

    const charges = (await postings()).filter(l => l.kind === 'charge');

    expect(charges.find(c => c.chargeCodeId === ids.FOOD)!.folioId).toBe(window2);
    expect(charges.find(c => c.chargeCodeId === ids.BEV)!.folioId).not.toBe(window2);
  });

  it('rolls the whole delivery back while night audit runs, and delivers once it is over', async () => {
    const order = await readyOrder();
    await sys(tx => tx.update(businessDay).set({ status: 'auditing' }).where(eq(businessDay.propertyId, ids.pokhara!)));

    expect((await deliver(order.id)).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { businessDate: ['auditing'] } });
    expect(await postings()).toEqual([]);
    expect((await sys(tx => tx.select({ status: kitchenOrder.status }).from(kitchenOrder)))[0]!.status).toBe('ready');
    expect(await sys(tx => tx.select({ postingId: kitchenOrderItem.postingId }).from(kitchenOrderItem).where(sql`${kitchenOrderItem.postingId} is not null`))).toEqual([]);

    // The audit closes the day; the order posts on the business date it is delivered, not the KOT's
    await sys(async (tx) => {
      await tx.update(businessDay).set({ status: 'closed', closedAt: new Date(), closedBy: 'system' }).where(eq(businessDay.propertyId, ids.pokhara!));
      await tx.insert(businessDay).values({ orgId: ORG, propertyId: ids.pokhara!, businessDate: '2026-12-08' });
      await tx.update(property).set({ currentBusinessDate: '2026-12-08' }).where(eq(property.id, ids.pokhara!));
    });

    expect(await deliver(order.id)).toMatchObject({ ok: true });
    expect(new Set((await postings()).map(l => l.businessDate))).toEqual(new Set(['2026-12-08']));
    expect((await sys(tx => tx.select({ businessDate: kitchenOrder.businessDate }).from(kitchenOrder)))[0]!.businessDate).toBe(TODAY);
  });

  it('lets waiters and the front office manager deliver, not the kitchen or the front desk, and then allows check-out', async () => {
    const order = await readyOrder();
    for (const user of ['user_chef', 'user_fd']) {
      as(user);

      expect((await deliver(order.id)).error.code).toBe('FORBIDDEN');
    }
    as('user_fd');

    expect((await call(checkOut, { reservationId: ids.inHouse, version: 1, settleWithBalance: false })).error).toMatchObject({ fieldErrors: { kitchenOrders: ['1'] } });

    as('user_fom');

    expect(await deliver(order.id)).toMatchObject({ ok: true });

    as('user_fd');

    expect((await call(checkOut, { reservationId: ids.inHouse, version: 1, settleWithBalance: false })).error?.fieldErrors?.kitchenOrders).toBeUndefined();
  });

  it('lists undelivered orders as a night audit pre-check, which can be acknowledged to carry them over', async () => {
    const ready = await readyOrder();
    as('user_fd');
    await call(placeKitchenOrder, { reservationId: ids.inHouse, items: [{ menuItemId: ids.tea, quantity: 1 }], note: '' });
    const scope = { orgId: ORG, propertyId: ids.pokhara! };

    const checks = await sys(tx => loadPrechecks(tx, scope, TODAY));

    expect(checks.kitchen_order).toMatchObject([
      { id: ready.id, kotNo: 1, room: '101', guest: 'Asha Gurung', status: 'ready', acknowledged: null },
      { kotNo: 2, status: 'placed' },
    ]);

    as('user_na');

    expect(await call(acknowledgePrechecks, { check: 'kitchen_order', itemIds: [ready.id], note: null })).toMatchObject({ ok: true });
    expect((await sys(tx => loadPrechecks(tx, scope, TODAY))).kitchen_order[0]!.acknowledged).toMatchObject({ by: 'user_na' });

    as('user_waiter');
    await deliver(ready.id);

    expect((await sys(tx => loadPrechecks(tx, scope, TODAY))).kitchen_order.map(k => k.kotNo)).toEqual([2]);
  });

  it('prints the items behind each KOT line on the invoice, leaving out a charge reversed before it was issued', async () => {
    const first = await readyOrder();
    await deliver(first.id);
    const second = await readyOrder([{ menuItemId: ids.thali!, quantity: 1 }]);
    await deliver(second.id);
    const thali = (await postings()).find(l => l.kind === 'charge' && l.sourceRef === `kot:${second.id}:${ids.FOOD}`)!;
    as('user_fom');

    expect(await call(reversePosting, { postingId: thali.id, reason: 'Sent back' })).toMatchObject({ ok: true });

    const issued = await call(issueInvoice, { folioId: thali.folioId, buyerName: '', buyerPan: '' });

    expect(issued).toMatchObject({ ok: true });

    const doc = await sys(tx => loadInvoiceDocument(tx, { orgId: ORG, propertyId: ids.pokhara! }, issued.data.id));

    expect(doc!.data.orderedItems).toEqual([
      { kotNo: 1, businessDate: TODAY, name: 'Chicken momo', quantity: 2, unitPriceMinor: '45000', amountMinor: '90000' },
      { kotNo: 1, businessDate: TODAY, name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', amountMinor: '12000' },
    ]);
    // The items add up to the KOT's printed lines
    expect(doc!.data.lines.filter(l => l.description.startsWith('KOT 1')).reduce((sum, l) => sum + BigInt(l.amountMinor), 0n)).toBe(102000n);
  });

  it('shows the same items on the folio as on each window\'s invoice, after a charge is moved on twice', async () => {
    const order = await readyOrder();
    await deliver(order.id);
    const [w2, w3] = await sys(tx => tx.insert(folio).values([2, 3].map(windowNo => ({ orgId: ORG, propertyId: ids.pokhara!, reservationId: ids.inHouse!, windowNo, payeeName: `Window ${windowNo}` }))).returning({ id: folio.id }));
    const tea = (await postings()).find(l => l.kind === 'charge' && l.chargeCodeId === ids.BEV)!;
    as('user_fom');

    expect(await call(transferPostings, { postingIds: [tea.id], to: { folioId: w2!.id } })).toMatchObject({ ok: true });

    const onW2 = (await postings()).find(l => l.kind === 'charge' && l.folioId === w2!.id && l.amountMinor > 0n)!;

    expect(await call(transferPostings, { postingIds: [onW2.id], to: { folioId: w3!.id } })).toMatchObject({ ok: true });

    const folios = await getFolios(await requireTenant('pokhara'), { reservationId: ids.inHouse! });
    // What a window's invoice bills: its live charges, not one reversed or moved off
    const live = (no: number) => folios.find(w => w.windowNo === no)!.postings.filter(p => !p.parentPostingId && !p.reversedBy && !p.reversesPostingId && !p.movedBy && !p.movesPostingId);
    const momo = { kotNo: 1, businessDate: TODAY, name: 'Chicken momo', quantity: 2, unitPriceMinor: '45000', amountMinor: '90000' };
    const masala = { kotNo: 1, businessDate: TODAY, name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', amountMinor: '12000' };

    const shown = (no: number) => live(no).flatMap(p => p.items ?? []).map(({ id: _id, ...item }) => item);

    expect(shown(1)).toEqual([momo]);
    expect(shown(2)).toEqual([]);
    expect(shown(3)).toEqual([masala]);

    for (const [no, items] of [[1, [momo]], [3, [masala]]] as const) {
      const issued = await call(issueInvoice, { folioId: folios.find(w => w.windowNo === no)!.id, buyerName: '', buyerPan: '' });

      expect(issued).toMatchObject({ ok: true });
      expect((await sys(tx => loadInvoiceDocument(tx, { orgId: ORG, propertyId: ids.pokhara! }, issued.data.id)))!.data.orderedItems).toEqual(items);
    }
  });

  it('prunes guest attempts older than a week, and keeps the rest', async () => {
    const roomId = (await sys(tx => tx.select({ id: room.id }).from(room).where(eq(room.number, '101'))))[0]!.id;
    await sys(tx => tx.insert(guestAccessAttempt).values([
      { orgId: ORG, propertyId: ids.pokhara!, roomId, ipHash: 'h', kind: 'verify', ok: false, createdAt: new Date(Date.now() - 8 * 86_400_000) },
      { orgId: ORG, propertyId: ids.pokhara!, roomId, ipHash: 'h', kind: 'order', ok: true, createdAt: new Date(Date.now() - 6 * 86_400_000) },
    ]));

    expect(await sys(tx => pruneGuestAttempts({ tx, orgId: null, payload: {}, jobId: 'j', attempt: 1 }))).toEqual({ removed: 1 });
    expect(await sys(tx => tx.select({ kind: guestAccessAttempt.kind }).from(guestAccessAttempt))).toEqual([{ kind: 'order' }]);
  });
});
