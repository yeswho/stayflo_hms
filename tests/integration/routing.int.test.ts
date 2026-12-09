import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { addRoutingRule, addWindow, postCharge, removeRoutingRule, reversePosting, transferPostings } from '@/features/folio/actions';
import { getFolios, getRoutingRules } from '@/features/folio/queries';
import { cancelReservation, createReservation } from '@/features/reservations/actions';
import { reservationCancelled } from '@/features/reservations/jobs';
import { chargeCode, folio, folioPosting, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Routing rules and transfers end to end (Unit 4.3): which window a charge lands on, moving charges
// between windows and reservations, and what that means for reversals, against one in-process database.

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

describe('routing and transfers (Unit 4.3)', () => {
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

  const windows = async (id: string) => {
    expect((await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Everest Treks', payeePan: '123456789' })).ok).toBe(true);
    expect((await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Annapurna Tours', payeePan: null })).ok).toBe(true);

    return { w1: await windowOf(id, 1), w2: await windowOf(id, 2), w3: await windowOf(id, 3) };
  };
  const route = (reservationId: string, match: object, targetFolioId: string, validFrom: string | null = null, validTo: string | null = null) =>
    call(addRoutingRule, { reservationId, match, targetFolioId, validFrom, validTo });
  const balances = async (id: string) => (await getFolios(await ctx(), { reservationId: id })).map(w => w.balanceMinor);
  const total = async () => (await db().select().from(folioPosting)).reduce((sum, p) => sum + p.amountMinor, 0n);

  it('routes a charge aimed at window 1 by the most specific rule in force', async () => {
    const id = await book();
    const { w1, w2, w3 } = await windows(id);

    expect(await route(id, { kind: 'all' }, w3)).toMatchObject({ ok: true });
    expect(await route(id, { kind: 'category', category: 'fnb' }, w2)).toMatchObject({ ok: true });
    expect(await route(id, { kind: 'code', chargeCodeId: codes.BEV }, w3, day(1))).toMatchObject({ ok: true });

    // Category beats all; the BEV rule starts tomorrow
    expect(await charge(w1, 'FOOD', '1000')).toMatchObject({ ok: true, data: { windowNo: 2, routed: true } });
    expect(await charge(w1, 'BEV', '100')).toMatchObject({ ok: true, data: { windowNo: 2, routed: true } });
    expect(await charge(w1, 'MISC', '100')).toMatchObject({ ok: true, data: { windowNo: 3, routed: true } });
    // A charge posted to a window on purpose stays there
    expect(await charge(w3, 'FOOD', '100')).toMatchObject({ ok: true, data: { windowNo: 3, routed: false } });

    // Tomorrow the code rule beats the category rule
    await db().update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara));

    expect(await charge(w1, 'BEV', '100')).toMatchObject({ ok: true, data: { windowNo: 3, routed: true } });

    // A closed window is passed over: the next rule applies
    await db().update(folio).set({ status: 'closed' }).where(eq(folio.id, w2));

    expect(await charge(w1, 'FOOD', '100')).toMatchObject({ ok: true, data: { windowNo: 3, routed: true } });

    expect((await getRoutingRules(await ctx(), id)).map(r => [r.match.kind, r.targetWindowNo])).toEqual([['code', 3], ['category', 2], ['all', 3]]);
  });

  it('refuses overlapping rules, window 1 and other reservations\' windows; removes rules', async () => {
    const id = await book();
    const { w1, w2, w3 } = await windows(id);
    const other = await book();

    expect(await route(id, { kind: 'category', category: 'room' }, w2, day(0), day(2))).toMatchObject({ ok: true });
    expect(await route(id, { kind: 'category', category: 'room' }, w3, day(1), day(3))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { match: ['overlap'] } } });
    expect(await route(id, { kind: 'category', category: 'room' }, w3, day(2), day(3))).toMatchObject({ ok: true });
    expect(await route(id, { kind: 'all' }, w1)).toMatchObject({ ok: false, error: { fieldErrors: { targetFolioId: ['window_1'] } } });
    expect(await route(other, { kind: 'all' }, w2)).toMatchObject({ ok: false, error: { fieldErrors: { targetFolioId: ['not_found'] } } });
    expect(await route(id, { kind: 'all' }, w2, day(2), day(1))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    const [rule] = await getRoutingRules(await ctx(), id);
    as('user_hka');

    expect(await call(removeRoutingRule, { id: rule!.id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    expect(await call(removeRoutingRule, { id: rule!.id })).toMatchObject({ ok: true });
    expect(await getRoutingRules(await ctx(), id)).toHaveLength(1);
  });

  it('moves charges with their taxes; the total is unchanged and revenue counted once', async () => {
    const id = await book();
    const { w1, w2 } = await windows(id);
    const food = await charge(w1, 'FOOD', '1000');
    const laundry = await charge(w1, 'LAUNDRY', '500');
    const before = await total();
    const revenue = async () => (await db().select().from(folioPosting).where(eq(folioPosting.kind, 'charge'))).reduce((sum, p) => sum + p.amountMinor, 0n);
    const revenueBefore = await revenue();

    // Accountants may read and reverse, not move
    as('user_acc');

    expect(await call(transferPostings, { postingIds: [food.data.id], to: { folioId: w2 } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    expect(await call(transferPostings, { postingIds: [food.data.id, laundry.data.id], to: { folioId: w2 } })).toMatchObject({ ok: true, data: { moved: 2, totalMinor: String(124300 + 62150) } });
    expect(await balances(id)).toEqual(['0', String(124300 + 62150), '0']);
    expect(await total()).toBe(before);
    expect(await revenue()).toBe(revenueBefore);

    // Once only; a tax line or a transfer line doesn't move on its own; not to the window it's on
    expect(await call(transferPostings, { postingIds: [food.data.id], to: { folioId: w2 } })).toMatchObject({ ok: false, error: { fieldErrors: { postingIds: ['moved_or_reversed'] } } });

    const tax = (await db().select().from(folioPosting).where(eq(folioPosting.parentPostingId, food.data.id)))[0]!;

    expect(await call(transferPostings, { postingIds: [tax.id], to: { folioId: w2 } })).toMatchObject({ ok: false, error: { fieldErrors: { postingIds: ['kind'] } } });

    const [moved] = (await getFolios(await ctx(), { reservationId: id }))[1]!.postings.filter(p => !p.parentPostingId);

    expect(await call(transferPostings, { postingIds: [moved!.id], to: { folioId: w2 } })).toMatchObject({ ok: false, error: { fieldErrors: { postingIds: ['same_folio'] } } });

    // The view names the other side of each move
    const [one, two] = await getFolios(await ctx(), { reservationId: id });
    const out = one!.postings.find(p => p.movesPostingId === food.data.id)!;

    expect(out.counterpart).toEqual({ windowNo: 2, payeeName: 'Everest Treks', confirmationNo: expect.stringMatching(/^POK-/) });
    expect(one!.postings.find(p => p.id === food.data.id)!.movedBy).toBe(out.id);
    expect(two!.postings.find(p => p.id === moved!.id)!.counterpart).toMatchObject({ windowNo: 1, payeeName: 'Asha' });
  });

  it('reverses a moved charge where it now is, never where it was', async () => {
    as('user_fom');
    const id = await book();
    const { w1, w2 } = await windows(id);
    const food = await charge(w1, 'FOOD', '1000');

    expect((await call(transferPostings, { postingIds: [food.data.id], to: { folioId: w2 } })).ok).toBe(true);
    expect(await call(reversePosting, { postingId: food.data.id, reason: 'Wrong guest' })).toMatchObject({ ok: false, error: { fieldErrors: { postingId: ['moved'] } } });

    const out = (await db().select().from(folioPosting).where(eq(folioPosting.movesPostingId, food.data.id)))[0]!;

    expect(await call(reversePosting, { postingId: out.id, reason: 'Wrong guest' })).toMatchObject({ ok: false, error: { fieldErrors: { postingId: ['transfer_line'] } } });

    const into = (await getFolios(await ctx(), { reservationId: id }))[1]!.postings.find(p => p.kind === 'charge')!;

    expect(await call(reversePosting, { postingId: into.id, reason: 'Wrong guest' })).toMatchObject({ ok: true, data: { totalMinor: '-124300' } });
    expect(await balances(id)).toEqual(['0', '0', '0']);
    // A reversed charge can't be moved
    expect(await call(transferPostings, { postingIds: [into.id], to: { folioId: w1 } })).toMatchObject({ ok: false, error: { fieldErrors: { postingIds: ['moved_or_reversed'] } } });
  });

  it('moves to another reservation of the property by confirmation number, never to another property', async () => {
    const id = await book();
    const target = await book();
    const food = await charge(await windowOf(id), 'FOOD', '1000');
    const confirmationNo = (await stay(target)).confirmationNo;

    expect(await call(transferPostings, { postingIds: [food.data.id], to: { confirmationNo: confirmationNo.toLowerCase(), windowNo: 1 } })).toMatchObject({ ok: true });
    expect(await balances(target)).toEqual(['124300']);
    expect(await call(transferPostings, { postingIds: [food.data.id], to: { confirmationNo, windowNo: 4 } })).toMatchObject({ ok: false, error: { fieldErrors: { to: ['not_found'] } } });

    // Another property of the same group: its folios and its postings are out of reach
    const elsewhere = await systemTransaction(db(), async (tx) => {
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: TODAY }).returning({ id: property.id });
      await seedAccounting(tx, { orgId: ORG, propertyId: p!.id });
      const [house] = await tx.insert(folio).values({ orgId: ORG, propertyId: p!.id, windowNo: 1, payeeName: 'Walk-in' }).returning({ id: folio.id });
      const [code] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, p!.id), eq(chargeCode.code, 'MISC')));
      const [line] = await tx.insert(folioPosting).values({ orgId: ORG, propertyId: p!.id, folioId: house!.id, businessDate: TODAY, kind: 'charge', chargeCodeId: code!.id, unitAmountMinor: 100n, amountMinor: 100n, currency: 'NPR', description: 'Misc', createdBy: 'seed' }).returning({ id: folioPosting.id });
      return { folioId: house!.id, postingId: line!.id };
    });
    const mine = await charge(await windowOf(target), 'MISC', '100');

    expect(await call(transferPostings, { postingIds: [mine.data.id], to: { folioId: elsewhere.folioId } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { to: ['not_found'] } } });
    expect(await call(transferPostings, { postingIds: [elsewhere.postingId], to: { folioId: await windowOf(target) } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { postingIds: ['not_found'] } } });
  });

  it('routes the cancellation fee too', async () => {
    as('user_fom');
    const id = await book(ids.bar, 1, 3);
    const { w2 } = await windows(id);

    expect((await route(id, { kind: 'category', category: 'misc' }, w2)).ok).toBe(true);
    expect((await call(cancelReservation, { id, version: (await stay(id)).version, reason: 'Plans changed', waiveFee: false })).ok).toBe(true);

    const [event] = await db().select().from(outbox).where(eq(outbox.topic, 'reservation.cancelled'));
    const payload = event!.payload as { propertyId: string; reservationId: string; kind: 'cancelled'; feeMinor: string; currency: string };

    expect(await tenantTransaction(db(), { orgId: ORG }, tx => reservationCancelled({ tx, orgId: ORG, payload, jobId: event!.id, attempt: 1 }))).toMatchObject({ posted: true });
    expect(await balances(id)).toEqual(['0', '1130000', '0']);
  });
});
