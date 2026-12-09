import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { addWindow, createHouseAccount, postCharge, reversePosting } from '@/features/folio/actions';
import { getFolios, getHouseAccounts } from '@/features/folio/queries';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { cancelReservation, createReservation } from '@/features/reservations/actions';
import { reservationCancelled } from '@/features/reservations/jobs';
import { account, chargeCode, folio, folioPosting, guest, journalEntry, journalLine, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Folios and postings end to end (Unit 4.2): charges with their taxes, reversals, windows, house
// accounts, the database's append-only and business-date guards, the cancellation fee job and the
// check-out guard, against one in-process database.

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

const pgCode = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
};

describe('folios and postings (Unit 4.2)', () => {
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

  it('posts a charge with its compound taxes as separate lines, and the balance is their sum', async () => {
    const id = await book();
    const window = await windowOf(id);

    // FOOD carries SC 10% then VAT 13% on (net + SC): 1,000 + 100 + 143 = 1,243
    expect(await charge(window, 'FOOD', '1000')).toMatchObject({ ok: true, data: { totalMinor: '124300' } });
    // Inclusive: 1,243 entered → net 1,000, SC 100, VAT 143
    expect(await charge(window, 'FOOD', '1243', { taxInclusive: true, description: 'Dinner' })).toMatchObject({ ok: true, data: { totalMinor: '124300' } });
    // MISC carries VAT only; quantity × unit
    expect(await charge(window, 'MISC', '100', { quantity: 3 })).toMatchObject({ ok: true, data: { totalMinor: '33900' } });

    const [w] = await getFolios(await ctx(), { reservationId: id });

    expect(w!.balanceMinor).toBe(String(124300 * 2 + 33900));
    expect(w!.postings.map(p => `${p.kind} ${p.description} ${p.amountMinor}`)).toEqual([
      'charge Food 100000',
      'tax Service charge 10000',
      'tax VAT 14300',
      'charge Dinner 100000',
      'tax Service charge 10000',
      'tax VAT 14300',
      'charge Miscellaneous 30000',
      'tax VAT 3900',
    ]);

    const rows = await db().select().from(folioPosting);

    expect(new Set(rows.map(r => r.businessDate))).toEqual(new Set([TODAY]));
    expect(rows.filter(r => r.kind === 'tax').every(r => r.parentPostingId)).toBe(true);
  });

  it('reverses a charge and its taxes once, with a reason, on today\'s business date', async () => {
    const id = await book();
    const window = await windowOf(id);
    const posted = await charge(window, 'FOOD', '1000');
    await charge(window, 'MISC', '100');

    // Front desk may post, not reverse
    expect(await call(reversePosting, { postingId: posted.data.id, reason: 'Wrong room' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');

    expect(await call(reversePosting, { postingId: posted.data.id, reason: 'x' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    // A closed day's charge is reversed on the current day
    await db().update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara));
    const reversed = await call(reversePosting, { postingId: posted.data.id, reason: 'Posted to the wrong guest' });

    expect(reversed).toMatchObject({ ok: true, data: { totalMinor: '-124300' } });
    expect(await call(reversePosting, { postingId: posted.data.id, reason: 'Again' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { postingId: ['reversed'] } } });
    expect(await call(reversePosting, { postingId: reversed.data.id, reason: 'Undo the undo' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { postingId: ['is_reversal'] } } });

    const tax = (await db().select().from(folioPosting).where(eq(folioPosting.parentPostingId, posted.data.id)))[0]!;

    expect(await call(reversePosting, { postingId: tax.id, reason: 'Only the tax' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { postingId: ['tax_line'] } } });

    const reversal = await db().select().from(folioPosting).where(eq(folioPosting.businessDate, day(1)));

    expect(reversal).toHaveLength(3);
    expect(reversal.every(r => r.reason === 'Posted to the wrong guest' && r.reversesPostingId)).toBe(true);

    const [w] = await getFolios(await ctx(), { reservationId: id });

    expect(w!.balanceMinor).toBe('11300');
    expect(w!.postings.find(p => p.id === posted.data.id)!.reversedBy).toBe(reversed.data.id);
  });

  it('keeps the ledger append-only and on the business date, whoever writes', async () => {
    const id = await book();
    const posted = await charge(await windowOf(id), 'MISC', '100');
    const scope = { orgId: ORG };
    const asApp = (fn: (tx: DbExecutor) => Promise<unknown>) => tenantTransaction(db(), scope, fn);

    // The app role has no UPDATE (beyond journal_entry_id) or DELETE
    expect(await pgCode(asApp(tx => tx.update(folioPosting).set({ amountMinor: 1n })))).toBe('42501');
    expect(await pgCode(asApp(tx => tx.delete(folioPosting)))).toBe('42501');
    // The trigger stops the table owner too
    expect(await pgCode(db().update(folioPosting).set({ amountMinor: 1n }))).toBe('55000');
    expect(await pgCode(db().delete(folioPosting))).toBe('55000');

    // journal_entry_id is set once (to a real entry: Unit 4.7's foreign key), and nothing else changes with it
    const [cash] = await db().select({ id: account.id }).from(account).where(eq(account.code, '1000'));
    const [journal, other] = await systemTransaction(db(), async (tx) => {
      const entries = await tx.insert(journalEntry).values([1, 2].map(() => ({ orgId: ORG, propertyId: ids.pokhara, businessDate: TODAY, source: 'folio_postings' as const, memo: 'Test', createdBy: 'test' }))).returning({ id: journalEntry.id });
      await tx.insert(journalLine).values(entries.flatMap(e => [{ orgId: ORG, propertyId: ids.pokhara, entryId: e.id, accountId: cash!.id, debitMinor: 1n }, { orgId: ORG, propertyId: ids.pokhara, entryId: e.id, accountId: cash!.id, creditMinor: 1n }]));
      return entries.map(e => e.id);
    });

    expect(await pgCode(asApp(tx => tx.update(folioPosting).set({ journalEntryId: journal }).where(eq(folioPosting.id, posted.data.id))))).toBe('ok');
    expect(await pgCode(asApp(tx => tx.update(folioPosting).set({ journalEntryId: other }).where(eq(folioPosting.id, posted.data.id))))).toBe('55000');
    expect(await pgCode(db().update(folioPosting).set({ journalEntryId: journal, description: 'Changed' }).where(eq(folioPosting.parentPostingId, posted.data.id)))).toBe('55000');

    // A posting on another day than the business date is refused
    const window = await windowOf(id);
    const row = { orgId: ORG, propertyId: ids.pokhara, folioId: window, kind: 'charge' as const, chargeCodeId: codes.MISC!, unitAmountMinor: 1n, amountMinor: 1n, currency: 'NPR', description: 'Back-dated', createdBy: 'user_fom' };

    expect(await pgCode(asApp(tx => tx.insert(folioPosting).values({ ...row, businessDate: day(-1) })))).toBe('23514');
    expect(await pgCode(asApp(tx => tx.insert(folioPosting).values({ ...row, businessDate: TODAY })))).toBe('ok');
  });

  it('adds windows, opens house accounts, and refuses closed or foreign folios', async () => {
    const id = await book();

    expect(await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Everest Treks', payeePan: '123456789' })).toMatchObject({ ok: true, data: { windowNo: 2 } });
    expect(await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Bad PAN', payeePan: '12' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await charge(await windowOf(id, 2), 'ROOM', '5000')).toMatchObject({ ok: true });

    const house = await call(createHouseAccount, { payeeName: 'Walk-in lunch', payeePan: '' });

    expect(house).toMatchObject({ ok: true });
    expect(await charge(house.data.id, 'BEV', '200')).toMatchObject({ ok: true, data: { totalMinor: '24860' } });

    const c = await ctx();

    expect(await getHouseAccounts(c)).toMatchObject([{ id: house.data.id, payeeName: 'Walk-in lunch', balanceMinor: '24860', status: 'open' }]);
    expect((await getFolios(c, { reservationId: id })).map(w => [w.windowNo, w.payeeName, w.balanceMinor])).toEqual([[1, 'Asha', '0'], [2, 'Everest Treks', '621500']]);

    // Housekeeping can't post; a settled folio takes nothing; an unknown code is a field error
    as('user_hka');

    expect(await charge(house.data.id, 'BEV', '200')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    expect(await call(postCharge, { folioId: house.data.id, chargeCodeId: crypto.randomUUID(), quantity: 1, unitPrice: '1', taxInclusive: false, description: null })).toMatchObject({ ok: false, error: { fieldErrors: { chargeCodeId: ['not_found'] } } });

    await db().update(folio).set({ status: 'settled' }).where(eq(folio.id, house.data.id));

    expect(await charge(house.data.id, 'BEV', '200')).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('blocks check-out while the folios owe money', async () => {
    const id = await book(ids.bar, 0, 1);

    expect((await call(checkIn, { reservationId: id, version: (await stay(id)).version, roomId: ids.room101, purposeOfVisit: 'Trekking', arrivedFrom: 'Kathmandu', nextDestination: 'Jomsom', cardSigned: true, idScanKeys: [], roomNotReady: null })).ok).toBe(true);

    const posted = await charge(await windowOf(id), 'LAUNDRY', '500');
    const leave = async (settleWithBalance = false) => call(checkOut, { reservationId: id, version: (await stay(id)).version, settleWithBalance });

    expect(await leave()).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { balance: ['621.50'] } } });
    // Front desk may not leave a balance
    expect(await leave(true)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    // Reversed to zero, the guest may go
    as('user_fom');

    expect((await call(reversePosting, { postingId: posted.data.id, reason: 'Laundry was complimentary' })).ok).toBe(true);
    expect(await leave()).toMatchObject({ ok: true });
  });

  it('posts the cancellation fee from the job, once', async () => {
    as('user_fom');
    const id = await book(ids.bar, 1, 3);

    expect(await call(cancelReservation, { id, version: (await stay(id)).version, reason: 'Plans changed', waiveFee: false })).toMatchObject({ ok: true });

    const [event] = await db().select().from(outbox).where(eq(outbox.topic, 'reservation.cancelled'));
    const payload = event!.payload as { propertyId: string; reservationId: string; kind: 'cancelled'; feeMinor: string; currency: string };

    expect(payload.feeMinor).toBe('1000000');

    const run = () => tenantTransaction(db(), { orgId: ORG }, tx => reservationCancelled({ tx, orgId: ORG, payload, jobId: event!.id, attempt: 1 }));

    expect(await run()).toMatchObject({ posted: true, totalMinor: '1130000' });
    expect(await run()).toMatchObject({ posted: false, why: 'already posted' });

    const [w] = await getFolios(await ctx(), { reservationId: id });

    expect(w!.postings.map(p => `${p.kind} ${p.description} ${p.amountMinor} ${p.source}`)).toEqual(['charge Cancellation fee 1000000 cancellation', 'tax VAT 130000 cancellation']);

    // A waived fee posts nothing
    const free = await book(ids.flex, 3, 4);

    expect((await call(cancelReservation, { id: free, version: (await stay(free)).version, reason: 'Plans changed', waiveFee: true })).ok).toBe(true);

    const waived = (await db().select().from(outbox).where(eq(outbox.topic, 'reservation.cancelled'))).find(e => (e.payload as { reservationId: string }).reservationId === free)!;

    expect(await tenantTransaction(db(), { orgId: ORG }, tx => reservationCancelled({ tx, orgId: ORG, payload: waived.payload as typeof payload, jobId: waived.id, attempt: 1 }))).toMatchObject({ posted: false, why: 'no fee' });
  });
});
