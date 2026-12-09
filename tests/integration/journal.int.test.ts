import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { postJournal } from '@/features/accounting/actions';
import { getTrialBalance } from '@/features/accounting/queries';
import { addWindow, postCharge, recordPayment, refundPayment, reversePosting, transferPostings } from '@/features/folio/actions';
import { createReservation } from '@/features/reservations/actions';
import { account, chargeCode, folio, folioPosting, guest, journalEntry, journalLine, organization, orgMember, payment, property, propertyMember, ratePlan, ratePrice, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The double-entry journal end to end (Unit 4.7): a day of charges, taxes, reversals, a transfer,
// payments and refunds journalized into one balanced entry, idempotently, day by day; the database refusing
// an unbalanced entry at COMMIT; and the trial balance, against one in-process database.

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

describe('journal (Unit 4.7)', () => {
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

  const pay = (folioId: string, extra: object = {}) =>
    call(recordPayment, { folioId, method: 'cash', amount: '1000', currency: 'NPR', fxRate: null, reference: null, cardLast4: null, ...extra });
  const post = async () => {
    as('user_acc');
    const result = await call(postJournal, {});
    as('user_fom');
    return result;
  };
  /** Balances by account code, + debit / − credit, from the journal. */
  const byAccount = async () => {
    const rows = await db()
      .select({ code: account.code, debit: journalLine.debitMinor, credit: journalLine.creditMinor })
      .from(journalLine)
      .innerJoin(account, eq(account.id, journalLine.accountId));
    const out: Record<string, bigint> = {};
    for (const row of rows) {
      out[row.code] = (out[row.code] ?? 0n) + row.debit - row.credit;
    }
    return out;
  };
  const nextDay = async () => {
    await systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara)));
  };
  const pgCode = async (run: Promise<unknown>) => {
    try {
      await run;
      return 'committed';
    } catch (error) {
      let cause: any = error;
      while (cause && !cause.code) {
        cause = cause.cause;
      }
      return cause?.code ?? String(error);
    }
  };

  it('journalizes a day into one balanced entry, once', async () => {
    as('user_fom');
    const id = await book();
    const w1 = await windowOf(id);

    // Room 10,000 + SC 10% + VAT 13% compound (FR-12.3): 10,000 / 1,000 / 1,430
    expect(await charge(w1, 'ROOM', '10000')).toMatchObject({ ok: true });

    const food = await charge(w1, 'FOOD', '500');
    const [foodPosting] = await db().select({ id: folioPosting.id }).from(folioPosting).where(and(eq(folioPosting.folioId, w1), eq(folioPosting.chargeCodeId, codes.FOOD!), eq(folioPosting.kind, 'charge')));

    expect(food.ok).toBe(true);
    expect(await call(reversePosting, { postingId: foodPosting!.id, reason: 'Wrong room' })).toMatchObject({ ok: true });

    // Laundry moved to a company window: revenue and tax count once
    expect(await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Everest Treks', payeePan: null })).toMatchObject({ ok: true });

    await charge(w1, 'LAUNDRY', '200');
    const [laundry] = await db().select({ id: folioPosting.id }).from(folioPosting).where(and(eq(folioPosting.chargeCodeId, codes.LAUNDRY!), eq(folioPosting.kind, 'charge')));

    expect(await call(transferPostings, { postingIds: [laundry!.id], to: { folioId: await windowOf(id, 2) } })).toMatchObject({ ok: true });

    // Payments by cash and card, and a cash refund
    expect(await pay(w1, { amount: '5000' })).toMatchObject({ ok: true });
    expect(await pay(w1, { method: 'card_terminal', amount: '3000', cardLast4: '4242' })).toMatchObject({ ok: true });

    as('user_acc');
    const [cash] = await db().select({ id: payment.id }).from(payment).where(eq(payment.method, 'cash'));

    expect(await call(refundPayment, { folioId: w1, paymentId: cash!.id, method: 'cash', amount: '100', reference: null, reason: 'Overpaid' })).toMatchObject({ ok: true });

    as('user_fd');

    expect(await call(postJournal, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const first = await post();

    expect(first).toMatchObject({ ok: true, data: { entries: [{ businessDate: TODAY }] } });

    // Every posting points at the entry; the entry balances
    const postings = await db().select({ entry: folioPosting.journalEntryId, amount: folioPosting.amountMinor }).from(folioPosting);

    expect(new Set(postings.map(p => p.entry))).toEqual(new Set([first.data.entries[0].entryId]));

    const accounts = await byAccount();
    const guestLedger = postings.reduce((sum, p) => sum + p.amount, 0n);

    expect(Object.values(accounts).reduce((sum, v) => sum + v, 0n)).toBe(0n);
    expect(accounts).toEqual({
      1000: 5_000_00n - 100_00n, // cash in, refund out
      1020: 3_000_00n, // card clearing
      1100: guestLedger, // the guest ledger is what the folios owe
      2100: -(1_430_00n + 28_60n), // VAT: room, laundry (food reversed)
      2110: -(1_000_00n + 20_00n), // service charge: room, laundry
      4000: -10_000_00n,
      4100: 0n, // food charged and reversed
      4200: -200_00n, // laundry once, though it moved windows
    });
    expect(guestLedger).toBe(12_430_00n + 248_60n - 8_000_00n + 100_00n);

    // Nothing waits, so a second run writes nothing
    expect(await post()).toMatchObject({ ok: true, data: { entries: [] } });
    expect(await db().select().from(journalEntry)).toHaveLength(1);
  });

  it('journalizes day by day, and the trial balance balances as of any day', async () => {
    as('user_fom');
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '5000');
    await pay(w1, { method: 'bank', amount: '2000', reference: 'NIBL-1' });
    await nextDay();
    await charge(w1, 'MISC', '1000');

    const waiting = await getTrialBalance(await ctx(), day(1));

    expect(waiting).toMatchObject({ rows: [], totalDebitMinor: '0', totalCreditMinor: '0', waiting: { from: TODAY }, journaledThrough: null });

    const run = await post();

    expect(run.data.entries.map((e: any) => e.businessDate)).toEqual([TODAY, day(1)]);

    const tb = await getTrialBalance(await ctx(), day(1));

    expect(tb.totalDebitMinor).toBe(tb.totalCreditMinor);
    expect(tb).toMatchObject({ waiting: { postings: 0, from: null }, journaledThrough: day(1) });
    expect(tb.rows.find(r => r.code === '1010')).toMatchObject({ name: 'Bank', debitMinor: '200000', creditMinor: '0' });
    expect(tb.rows.find(r => r.code === '4300')).toMatchObject({ debitMinor: '0', creditMinor: '100000' });

    // As of the first day: only its entry
    const before = await getTrialBalance(await ctx(), TODAY);

    expect(before.rows.find(r => r.code === '4300')).toBeUndefined();
    expect(before.totalDebitMinor).toBe(before.totalCreditMinor);
  });

  it('refuses an unbalanced or empty entry at COMMIT, and any change to the journal', async () => {
    const [ledger] = await db().select({ id: account.id }).from(account).where(eq(account.code, '1100'));
    const [revenue] = await db().select({ id: account.id }).from(account).where(eq(account.code, '4000'));
    const entry = (lines: Array<{ accountId: string; debitMinor?: bigint; creditMinor?: bigint }>) => tenantTransaction(db(), { orgId: ORG }, async (tx) => {
      const [e] = await tx.insert(journalEntry).values({ orgId: ORG, propertyId: ids.pokhara, businessDate: TODAY, source: 'folio_postings', memo: 'Test', createdBy: 'test' }).returning({ id: journalEntry.id });
      for (const line of lines) {
        await tx.insert(journalLine).values({ orgId: ORG, propertyId: ids.pokhara, entryId: e!.id, ...line });
      }
    });

    expect(await pgCode(entry([{ accountId: ledger!.id, debitMinor: 100n }, { accountId: revenue!.id, creditMinor: 99n }]))).toBe('23514');
    expect(await pgCode(entry([]))).toBe('23514');
    expect(await pgCode(entry([{ accountId: ledger!.id, debitMinor: 100n, creditMinor: 100n }]))).toBe('23514');
    expect(await db().select().from(journalEntry)).toEqual([]);
    // Balanced across several statements: fine, because the check waits for COMMIT
    expect(await pgCode(entry([{ accountId: ledger!.id, debitMinor: 100n }, { accountId: revenue!.id, creditMinor: 60n }, { accountId: revenue!.id, creditMinor: 40n }]))).toBe('committed');
    // Append-only, even for the owner
    expect(await pgCode(systemTransaction(db(), tx => tx.update(journalLine).set({ debitMinor: 1n })))).toBe('SF001');
    expect(await pgCode(systemTransaction(db(), tx => tx.delete(journalEntry)))).toBe('SF001');

    // A journaled posting can't be pointed at another entry
    as('user_fom');
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '100');
    await post();
    const [other] = await db().select({ id: journalEntry.id }).from(journalEntry).where(eq(journalEntry.memo, 'Test'));

    expect(await pgCode(systemTransaction(db(), tx => tx.update(folioPosting).set({ journalEntryId: other!.id })))).toBe('55000');
  });
});
