import type { TestDb } from '@tests/support/db';
import type { EmailMessage, EmailProvider } from '@/features/notifications/providers/types';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { journalizeBusinessDate, seedAccounting } from '@/features/accounting';
import { linkWindow, recordArPayment, saveCompanyAccount, sendStatement, transferToCityLedger, writeOffItem } from '@/features/city-ledger/actions';
import { sendStatementEmail } from '@/features/city-ledger/jobs';
import { createHouseAccount, postCharge } from '@/features/folio/actions';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { setEmailProvider } from '@/features/notifications/providers';
import { runReport } from '@/features/reports/service/reports';
import { createReservation } from '@/features/reservations/actions';
import { account, arAllocation, arItem, chargeCode, companyAccount, emailLog, folio, folioPosting, guest, invoice, journalEntry, journalLine, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The city ledger (Unit 11.3, ADR-035, FR-23.3): company accounts, windows billed to them at check-out or by
// hand, the credit limit, payments allocated oldest first, write-offs, the journal for each, aging at a
// date, and statements by email.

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
type Result = { ok: boolean; data?: any; error?: any };

describe('city ledger (Unit 11.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '', room101: '' };
  const codes: Record<string, string> = {};
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const setDate = (date: string) => systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara)));
  const company = async (extra: object = {}) => {
    const saved = await call(saveCompanyAccount, { id: null, name: 'Everest Treks', taxId: '600000001', email: 'accounts@everest.example', address: 'Thamel, Kathmandu', contactName: 'Pema', creditLimit: '', paymentTermsDays: 30, isActive: true, ...extra });

    expect(saved.ok).toBe(true);

    return saved.data.id as string;
  };
  /** A house account with a room-priced charge: 10,000 + 10 % service + 13 % VAT = 11,300. */
  const owing = async (amount = '10000') => {
    const made = await call(createHouseAccount, { payeeName: 'Walk-in', payeePan: null });
    const charged = await call(postCharge, { folioId: made.data.id, chargeCodeId: codes.MISC, quantity: 1, unitPrice: amount, taxInclusive: false, description: null });

    expect(charged.ok).toBe(true);

    return made.data.id as string;
  };
  const balanceOf = async (folioId: string) =>
    (await db().select({ sum: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` }).from(folioPosting).where(eq(folioPosting.folioId, folioId)))[0]!.sum;
  const roleAccount = async (key: 'city_ledger' | 'bank' | 'guest_ledger') => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.systemKey, key))))[0]!.id;
  const codeAccount = async (code: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code))))[0]!.id;
  /** Σ debit − Σ credit on an account over every journal entry. */
  const journalNet = async (accountId: string) =>
    BigInt((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, accountId)))[0]!.net);

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd', 'user_acc'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
      for (const c of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode)) {
        codes[c.code] = c.id;
      }
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const [r] = await tx.insert(room).values({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', floor: '1', hkStatus: 'inspected' }).returning({ id: room.id });
      ids.room101 = r!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), physical: 3 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'GB' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_gm');
  });

  afterAll(async () => {
    setEmailProvider(null);
    await h.testDb?.close();
  });

  it('keeps company accounts: unique names, the market\'s tax ID, a credit limit in minor units', async () => {
    const id = await company({ creditLimit: '50000' });

    expect((await db().select().from(companyAccount))[0]).toMatchObject({ id, kind: 'company', name: 'Everest Treks', taxId: '600000001', creditLimitMinor: 50_000_00n, paymentTermsDays: 30 });
    expect(await call(saveCompanyAccount, { id: null, name: 'everest treks', taxId: null, email: '', address: '', contactName: '', creditLimit: '', paymentTermsDays: 30, isActive: true }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });
    expect(await call(saveCompanyAccount, { id: null, name: 'Annapurna Tours', taxId: '12345', email: '', address: '', contactName: '', creditLimit: '', paymentTermsDays: 30, isActive: true }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { taxId: expect.any(Array) } } });

    // Front desk bills windows to accounts but doesn't keep them
    as('user_fd');

    expect(await call(saveCompanyAccount, { id, name: 'Everest', taxId: null, email: '', address: '', contactName: '', creditLimit: '', paymentTermsDays: 15, isActive: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('bills a linked window to the city ledger at check-out: invoiced to the company, settled, journaled', async () => {
    const accountId = await company();
    const booked = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: TODAY, departure: addDays(TODAY, 1), adults: 2, children: 0, source: 'phone', guarantee: 'company', specialRequests: '', override: null });
    const version = async () => (await db().select({ version: reservation.version }).from(reservation).where(eq(reservation.id, booked.data.id)))[0]!.version;

    expect((await call(checkIn, { reservationId: booked.data.id, version: await version(), roomId: ids.room101, purposeOfVisit: 'Business', arrivedFrom: 'Kathmandu', nextDestination: 'Kathmandu', cardSigned: true, idScanKeys: [], roomNotReady: null })).ok).toBe(true);

    const [w1] = await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, booked.data.id));
    await call(postCharge, { folioId: w1!.id, chargeCodeId: codes.ROOM, quantity: 1, unitPrice: '10000', taxInclusive: false, description: null });
    as('user_fd');

    expect((await call(linkWindow, { folioId: w1!.id, companyAccountId: accountId })).ok).toBe(true);

    const out = await call(checkOut, { reservationId: booked.data.id, version: await version(), settleWithBalance: false });

    expect(out).toMatchObject({ ok: true, data: { cityLedger: 1, invoices: [expect.stringMatching(/-000001$/)] } });
    expect(await balanceOf(w1!.id)).toBe('0');
    expect((await db().select({ buyer: invoice.buyerName, pan: invoice.buyerPan }).from(invoice))).toEqual([{ buyer: 'Everest Treks', pan: '600000001' }]);

    const [item] = await db().select().from(arItem);

    expect(item).toMatchObject({ companyAccountId: accountId, folioId: w1!.id, amountMinor: 12_430_00n, businessDate: TODAY, dueDate: addDays(TODAY, 30) });
    expect(item!.description).toMatch(/^Asha.* · .*-000001$/);
    expect(await db().select({ kind: folioPosting.kind, source: folioPosting.source, amount: folioPosting.amountMinor }).from(folioPosting).where(eq(folioPosting.kind, 'transfer')))
      .toEqual([{ kind: 'transfer', source: 'city_ledger', amount: -12_430_00n }]);

    // Night audit's journal: the stay's revenue and taxes, the guest ledger back to nothing, the city ledger owed
    await tenantTransaction(db(), scope(), tx => journalizeBusinessDate(tx, scope(), TODAY, 'user_fd'));

    expect(await journalNet(await roleAccount('city_ledger'))).toBe(12_430_00n);
    expect(await journalNet(await roleAccount('guest_ledger'))).toBe(0n);
  });

  it('refuses a transfer over the credit limit, and check-out with it, leaving everything as it was', async () => {
    const accountId = await company({ creditLimit: '11000' });
    const w = await owing();

    expect(await call(transferToCityLedger, { folioId: w, companyAccountId: accountId }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { companyAccountId: ['over_credit_limit', '11000.00'] } } });
    expect(await db().select().from(arItem)).toEqual([]);
    expect(await db().select().from(invoice)).toEqual([]);
    expect(await balanceOf(w)).toBe('1130000');

    await call(saveCompanyAccount, { id: accountId, name: 'Everest Treks', taxId: '600000001', email: '', address: '', contactName: '', creditLimit: '20000', paymentTermsDays: 30, isActive: true });

    expect((await call(transferToCityLedger, { folioId: w, companyAccountId: accountId })).ok).toBe(true);
    // 11,300 owed of 20,000: a second one of 11,300 is over
    expect(await call(transferToCityLedger, { folioId: await owing(), companyAccountId: accountId }))
      .toMatchObject({ ok: false, error: { fieldErrors: { companyAccountId: ['over_credit_limit', '8700.00'] } } });
    // Nothing left to bill on the first
    expect(await call(transferToCityLedger, { folioId: w, companyAccountId: accountId })).toMatchObject({ ok: false, error: { fieldErrors: { folioId: ['nothing_owed'] } } });
  });

  it('allocates a payment to the oldest items first, never past what is owed, and journals it', async () => {
    const accountId = await company();
    await setDate(addDays(TODAY, -40));
    const older = await owing('1000'); // 1,130
    await call(transferToCityLedger, { folioId: older, companyAccountId: accountId });
    await setDate(TODAY);
    const newer = await owing('2000'); // 2,260
    await call(transferToCityLedger, { folioId: newer, companyAccountId: accountId });
    as('user_acc');

    expect(await call(recordArPayment, { companyAccountId: accountId, method: 'bank', amount: '5000', reference: 'NIC-1', allocations: null }))
      .toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { amount: ['over_balance', '3390.00'] } } });
    expect(await call(recordArPayment, { companyAccountId: accountId, method: 'bank', amount: '2000', reference: null, allocations: null }))
      .toMatchObject({ ok: false, error: { fieldErrors: { reference: ['required'] } } });

    const paid = await call(recordArPayment, { companyAccountId: accountId, method: 'bank', amount: '2000', reference: 'NIC-1', allocations: null });

    expect(paid).toMatchObject({ ok: true, data: { amountMinor: '200000', allocated: 2 } });

    const allocations = await db().select({ item: arItem.folioId, amount: arAllocation.amountMinor }).from(arAllocation).innerJoin(arItem, eq(arItem.id, arAllocation.itemId));

    expect(allocations.sort((a, b) => Number(a.amount - b.amount))).toEqual([{ item: newer, amount: 870_00n }, { item: older, amount: 1_130_00n }]);
    expect(await journalNet(await roleAccount('bank'))).toBe(2_000_00n);
    expect(await journalNet(await roleAccount('city_ledger'))).toBe(-2_000_00n);

    // Allocations given by hand must name open items and add up
    const [newerItem] = await db().select({ id: arItem.id }).from(arItem).where(eq(arItem.folioId, newer));

    expect(await call(recordArPayment, { companyAccountId: accountId, method: 'cash', amount: '100', reference: null, allocations: [{ itemId: newerItem!.id, amount: '50' }] }))
      .toMatchObject({ ok: false, error: { fieldErrors: { allocations: ['sum'] } } });
    expect((await call(recordArPayment, { companyAccountId: accountId, method: 'cash', amount: '1390', reference: null, allocations: [{ itemId: newerItem!.id, amount: '1390' }] })).ok).toBe(true);
    expect(await call(recordArPayment, { companyAccountId: accountId, method: 'cash', amount: '1', reference: null, allocations: null }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_balance', '0.00'] } } });

    // Every entry balances: the deferred trigger let them commit
    const unbalanced = await db().select({ entry: journalLine.entryId }).from(journalLine).groupBy(journalLine.entryId).having(sql`sum(${journalLine.debitMinor}) <> sum(${journalLine.creditMinor})`);

    expect(unbalanced).toEqual([]);
  });

  it('writes off to an expense account only, within what is open, with permission', async () => {
    const accountId = await company();
    await call(transferToCityLedger, { folioId: await owing(), companyAccountId: accountId });
    const [item] = await db().select({ id: arItem.id }).from(arItem);
    const commissions = await codeAccount('5300');
    as('user_fd');

    expect(await call(writeOffItem, { itemId: item!.id, accountId: commissions, amount: '100', reason: 'OTA commission' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await call(writeOffItem, { itemId: item!.id, accountId: await codeAccount('4000'), amount: '100', reason: 'Wrong account' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { accountId: ['not_expense'] } } });
    expect(await call(writeOffItem, { itemId: item!.id, accountId: commissions, amount: '20000', reason: 'Too much' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_item', '11300.00'] } } });
    expect((await call(writeOffItem, { itemId: item!.id, accountId: commissions, amount: '1864.50', reason: 'OTA commission 15%' })).ok).toBe(true);
    expect(await journalNet(commissions)).toBe(1_864_50n);
    expect(await journalNet(await roleAccount('city_ledger'))).toBe(-1_864_50n);
    expect((await db().select({ source: journalEntry.source }).from(journalEntry)).map(e => e.source)).toEqual(['city_ledger']);
  });

  it('ages what was open on a date: items by their age, payments made by then', async () => {
    const accountId = await company({ creditLimit: '100000' });
    const billOn = async (date: string, amount: string) => {
      await setDate(date);
      await call(transferToCityLedger, { folioId: await owing(amount), companyAccountId: accountId });
    };
    await billOn(addDays(TODAY, -100), '1000'); // 1,130: 90+ on TODAY
    await billOn(addDays(TODAY, -45), '2000'); // 2,260: 31–60
    await billOn(addDays(TODAY, -5), '4000'); // 4,520: 0–30
    await setDate(addDays(TODAY, -2));
    as('user_acc');
    await call(recordArPayment, { companyAccountId: accountId, method: 'cash', amount: '1000', reference: null, allocations: null });
    await setDate(TODAY);

    const report = (to: string) => tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: 'ar_aging', from: to, to }));
    const now = await report(TODAY);

    expect(now.rows).toEqual([{ account: 'Everest Treks', kind: 'company', days_0_30: '452000', days_31_60: '226000', days_61_90: '0', days_90_plus: '13000', total: '691000', credit_limit: '10000000' }]);
    expect(now.totals).toMatchObject({ total: '691000' });

    // A week earlier: the newest item wasn't billed yet and the payment wasn't made
    const before = await report(addDays(TODAY, -7));

    expect(before.rows).toEqual([expect.objectContaining({ days_0_30: '0', days_31_60: '226000', days_61_90: '0', days_90_plus: '113000', total: '339000' })]);

    // Seven weeks earlier: only the oldest, then 51 days old
    expect((await report(addDays(TODAY, -49))).rows).toEqual([expect.objectContaining({ days_31_60: '113000', total: '113000' })]);
  });

  it('emails a statement with its PDF once per request', async () => {
    const accountId = await company();
    await call(transferToCityLedger, { folioId: await owing(), companyAccountId: accountId });
    const sent: EmailMessage[] = [];
    const provider: EmailProvider = { name: 'log', send: async (message) => {
      sent.push(message);
      return { id: `m${sent.length}` };
    } };
    setEmailProvider(provider);

    const queued = await call(sendStatement, { companyAccountId: accountId });

    expect(queued).toMatchObject({ ok: true, data: { to: 'accounts@everest.example' } });

    const [job] = await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'city_ledger.statement'));
    const payload = job!.payload as { propertyId: string; companyAccountId: string; asOf: string; requestId: string };
    const send = () => tenantTransaction(db(), scope(), tx => sendStatementEmail(tx, scope(), payload, { renderPdf: async html => new TextEncoder().encode(`%PDF ${html.includes('11,300.00')}`) }));

    expect(await send()).toMatchObject({ sent: true });
    expect(await send()).toMatchObject({ sent: false, skipped: 'already_sent' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'accounts@everest.example', subject: expect.stringContaining('Hotel Pokhara') });
    expect(Buffer.from(sent[0]!.attachments![0]!.contentBase64, 'base64').toString()).toBe('%PDF true');
    expect(await db().select({ kind: emailLog.kind }).from(emailLog)).toEqual([{ kind: 'statement' }]);

    // No statement address: nothing to send to
    const other = await company({ name: 'Annapurna Tours', taxId: null, email: '' });

    expect(await call(sendStatement, { companyAccountId: other })).toMatchObject({ ok: false, error: { fieldErrors: { email: ['missing'] } } });
  });

  it('keeps the ledger append-only for the app role', async () => {
    const accountId = await company();
    await call(transferToCityLedger, { folioId: await owing(), companyAccountId: accountId });

    await expect(tenantTransaction(db(), scope(), tx => tx.update(arItem).set({ amountMinor: 1n }))).rejects.toThrow();
    await expect(tenantTransaction(db(), scope(), tx => tx.delete(arItem))).rejects.toThrow();
    expect((await db().select({ amount: arItem.amountMinor }).from(arItem))[0]).toEqual({ amount: 11_300_00n });
  });
});
