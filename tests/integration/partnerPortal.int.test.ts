import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { recordArPayment, saveCompanyAccount } from '@/features/city-ledger/actions';
import { loadStatement } from '@/features/city-ledger/service/statement';
import { postCharge } from '@/features/folio/actions';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { invitePartner, revokePartner, setAccountPlans } from '@/features/partners/actions';
import { bookAsPartner, cancelAsPartner } from '@/features/partners/portal-actions';
import { searchPortal } from '@/features/partners/queries';
import { updateRatePlan } from '@/features/rates/actions';
import { account, arItem, arWriteOff, auditLog, chargeCode, companyAccount, folio, journalLine, organization, orgMember, outbox, partnerMember, property, propertyMember, ratePlan, ratePlanAccount, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requirePartner } from '@/server/partner-action';
import { claimInvitesIn, membershipsIn } from '@/server/partnerAccess';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The partner portal (Unit 12.2, FR-24.2, ADR-038): partners outside the organization claim invitations by
// verified address; each account sees and books only its own negotiated rates, and RLS keeps every other
// account's bookings, items and users out of its transactions. An agency's stays are billed gross and its
// commission on room revenue before tax is credited, then written off when the net is paid.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session, currentUser: async () => null }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
type Result = { ok: boolean; data?: any; error?: any };

describe('partner portal (Unit 12.2)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', agt: '', room101: '' };
  const codes: Record<string, string> = {};
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const staff = () => {
    h.session = { userId: 'user_gm', orgId: ORG, orgRole: 'org:member' };
  };
  const partner = (userId: string) => {
    h.session = { userId };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const portal = (fn: unknown, memberId: string, input: object) =>
    (fn as (c: object) => Promise<Result>)({ memberId, idempotencyKey: crypto.randomUUID(), input });
  const asPartner = <T>(accountId: string, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(db(), { orgId: ORG, partnerAccountId: accountId }, fn);

  const accountOf = async (name: string, extra: object = {}) => {
    staff();
    const saved = await call(saveCompanyAccount, { id: null, name, taxId: null, email: '', address: '', contactName: '', creditLimit: '', paymentTermsDays: 30, isActive: true, kind: 'agency', commission: '10', ...extra });

    expect(saved.ok).toBe(true);

    return saved.data.id as string;
  };
  /** Invites `email` to the account and claims it as `userId`; the membership id. */
  const member = async (accountId: string, userId: string, email: string) => {
    staff();

    expect((await call(invitePartner, { companyAccountId: accountId, email, name: 'Agent' })).ok).toBe(true);

    await anonymousTransaction(db(), tx => claimInvitesIn(tx, userId, [email]));
    const [mine] = await anonymousTransaction(db(), tx => membershipsIn(tx, userId));
    return mine!.memberId;
  };
  const stay = (nights = 2, extra: object = {}) => ({ arrival: TODAY, departure: addDays(TODAY, nights), adults: 2, children: 0, roomTypeId: ids.dlx, ratePlanId: ids.agt, firstName: 'Lena', lastName: 'Fischer', email: '', phone: '', reference: 'V-1042', requests: '', ...extra });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_gm', displayName: 'GM', clerkRole: 'org:member', clerkMembershipId: 'm_gm', clerkCreatedAt: 0, clerkUpdatedAt: 0, email: 'gm@pokhara.example' });
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' });
      await seedAccounting(tx, scope());
      for (const c of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode)) {
        codes[c.code] = c.id;
      }
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const [r] = await tx.insert(room).values({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', floor: '1', hkStatus: 'inspected' }).returning({ id: room.id });
      ids.room101 = r!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), physical: 3 })));
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } }).returning({ id: ratePlan.id });
      const [agt] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'AGT', name: 'Agency net', isPrivate: true, cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } }).returning({ id: ratePlan.id });
      ids.bar = bar!.id;
      ids.agt = agt!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 10 }, (_, i) => [
        { orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n },
        { orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.agt, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), amountMinor: 4_000_00n },
      ]).flat());
    });
    staff();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('invites by address, lets only a verified address claim it, and ends access at once', async () => {
    const trek = await accountOf('Trek Nepal');

    expect((await call(invitePartner, { companyAccountId: trek, email: 'Agent@Trek.example', name: 'Pasang' })).ok).toBe(true);
    expect(await db().select({ email: partnerMember.email, status: partnerMember.status, userId: partnerMember.userId }).from(partnerMember)).toEqual([{ email: 'agent@trek.example', status: 'invited', userId: null }]);
    expect(await db().select({ topic: outbox.topic }).from(outbox).where(eq(outbox.topic, 'partner.invited'))).toHaveLength(1);
    expect(await call(invitePartner, { companyAccountId: trek, email: 'agent@trek.example', name: 'Pasang' })).toMatchObject({ ok: false, error: { fieldErrors: { email: ['invited'] } } });

    // Someone else's address claims nothing; the invited one, in any case, claims it
    expect(await anonymousTransaction(db(), tx => claimInvitesIn(tx, 'user_other', ['someone@else.example']))).toBe(0);
    expect(await anonymousTransaction(db(), tx => claimInvitesIn(tx, 'user_agent', ['AGENT@trek.example']))).toBe(1);

    const portals = await anonymousTransaction(db(), tx => membershipsIn(tx, 'user_agent'));

    expect(portals).toEqual([expect.objectContaining({ orgId: ORG, propertyId: ids.pokhara, companyAccountId: trek, accountName: 'Trek Nepal', accountKind: 'agency', propertyName: 'Hotel Pokhara' })]);
    expect(await anonymousTransaction(db(), tx => membershipsIn(tx, 'user_other'))).toEqual([]);

    // Nobody but the member opens the portal; the tenant comes from the membership, not the request
    partner('user_other');

    await expect(requirePartner(portals[0]!.memberId)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    partner('user_agent');

    expect(await requirePartner(portals[0]!.memberId)).toMatchObject({ orgId: ORG, partnerAccountId: trek });

    staff();

    expect((await call(revokePartner, { memberId: portals[0]!.memberId })).ok).toBe(true);
    expect(await anonymousTransaction(db(), tx => membershipsIn(tx, 'user_agent'))).toEqual([]);

    partner('user_agent');

    expect(await portal(bookAsPartner, portals[0]!.memberId, stay())).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    // An OTA's account has no portal
    staff();
    await systemTransaction(db(), tx => tx.insert(companyAccount).values({ orgId: ORG, propertyId: ids.pokhara, kind: 'ota', name: 'Booking.com', createdBy: 'system' }));
    const [ota] = await db().select({ id: companyAccount.id }).from(companyAccount).where(eq(companyAccount.kind, 'ota'));

    expect(await call(invitePartner, { companyAccountId: ota!.id, email: 'x@booking.example', name: 'X' })).toMatchObject({ ok: false, error: { fieldErrors: { companyAccountId: ['ota'] } } });
  });

  it('shows each account only its own rates, and never sells a negotiated rate on the website', async () => {
    const trek = await accountOf('Trek Nepal');
    const corp = await accountOf('Himal Bank', { kind: 'company', commission: '' });

    expect((await call(setAccountPlans, { companyAccountId: trek, ratePlanIds: [ids.agt] })).ok).toBe(true);
    expect((await call(setAccountPlans, { companyAccountId: corp, ratePlanIds: [ids.bar] })).ok).toBe(true);

    const trekMember = await member(trek, 'user_trek', 'res@trek.example');
    const corpMember = await member(corp, 'user_corp', 'travel@himal.example');
    const plansIn = async (memberId: string, userId: string) => {
      partner(userId);
      const ctx = await requirePartner(memberId);
      const found = await searchPortal(ctx, { arrival: TODAY, departure: addDays(TODAY, 2), adults: 2, children: 0 });
      return found.ok ? found.offers.flatMap(o => o.plans.map(p => [p.code, p.totalMinor])) : found;
    };

    expect(await plansIn(trekMember, 'user_trek')).toEqual([['AGT', '994400']]);
    expect(await plansIn(corpMember, 'user_corp')).toEqual([['BAR', '1243000']]);

    // In the database too: as the bank, the agency's private plan and its links don't exist
    const codesSeen = (accountId: string) => asPartner(accountId, async tx => ({
      plans: (await tx.select({ code: ratePlan.code }).from(ratePlan)).map(p => p.code).sort(),
      links: (await tx.select({ accountId: ratePlanAccount.companyAccountId }).from(ratePlanAccount)).map(l => l.accountId),
    }));

    expect(await codesSeen(corp)).toEqual({ plans: ['BAR'], links: [corp] });
    expect(await codesSeen(trek)).toEqual({ plans: ['AGT', 'BAR'], links: [trek] });

    // The bank can't book the agency's rate by naming it
    partner('user_corp');

    expect(await portal(bookAsPartner, corpMember, stay())).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { ratePlanId: ['unavailable'] } } });

    // A negotiated rate is never on the website: the form refuses it, and so does the table
    staff();
    const update = await call(updateRatePlan, { id: ids.agt, code: 'AGT', name: 'Agency net', mealPlan: 'EP', taxInclusive: false, bookableOnline: true, isPrivate: true, pricing: { kind: 'base' }, cancellationPolicy: { type: 'non_refundable' }, sort: 0 });

    expect(update).toMatchObject({ ok: false, error: { fieldErrors: { bookableOnline: ['private'] } } });
    await expect(systemTransaction(db(), tx => tx.update(ratePlan).set({ bookableOnline: true }).where(eq(ratePlan.id, ids.agt)))).rejects.toMatchObject({ cause: expect.objectContaining({ code: '23514' }) });
  });

  it('books at once on the account, within its credit limit, and cancels only its own bookings', async () => {
    const trek = await accountOf('Trek Nepal', { creditLimit: '15000' });
    const other = await accountOf('Annapurna Holidays');
    await call(setAccountPlans, { companyAccountId: trek, ratePlanIds: [ids.agt] });
    await call(setAccountPlans, { companyAccountId: other, ratePlanIds: [ids.agt] });
    const memberId = await member(trek, 'user_trek', 'res@trek.example');
    partner('user_trek');

    const booked = await portal(bookAsPartner, memberId, stay());

    expect(booked).toMatchObject({ ok: true, data: { confirmationNo: expect.stringMatching(/^POK-/) } });

    const [row] = await db().select().from(reservation).where(eq(reservation.id, booked.data.reservationId));

    expect(row).toMatchObject({ source: 'portal', companyAccountId: trek, guarantee: 'company', status: 'confirmed', specialRequests: 'Ref V-1042' });
    expect(await db().select({ companyAccountId: folio.companyAccountId, payeeType: folio.payeeType, payeeName: folio.payeeName }).from(folio).where(eq(folio.reservationId, row!.id)))
      .toEqual([{ companyAccountId: trek, payeeType: 'company', payeeName: 'Trek Nepal' }]);
    // Audited as the partner, and the general manager hears of it
    expect(await db().select({ action: auditLog.action }).from(auditLog).where(and(eq(auditLog.actorType, 'partner'), eq(auditLog.actorUserId, 'user_trek'))))
      .toEqual(expect.arrayContaining([{ action: 'reservation.create' }, { action: 'partner.book' }]));
    expect((await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'notification'))).map(o => (o.payload as { kind: string }).kind)).toEqual(['partner_booking']);

    // Two nights at 4,000 come to 9,944 with service charge and VAT; another 9,944 is over 15,000
    expect(await portal(bookAsPartner, memberId, stay()))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { companyAccountId: ['over_credit_limit', '5056.00'] } } });

    // Another account's booking can't be cancelled from here, even by its id
    const otherMember = await member(other, 'user_other', 'res@annapurna.example');
    partner('user_other');
    const theirs = await portal(bookAsPartner, otherMember, stay(1));

    expect(theirs.ok).toBe(true);

    partner('user_trek');

    expect(await portal(cancelAsPartner, memberId, { reservationId: theirs.data.reservationId, version: 1 })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await portal(cancelAsPartner, memberId, { reservationId: row!.id, version: row!.version })).toMatchObject({ ok: true });
    expect((await db().select({ status: reservation.status }).from(reservation).where(eq(reservation.id, row!.id)))[0]).toEqual({ status: 'cancelled' });
  });

  it('never shows a partner another account\'s bookings, items or people (RLS)', async () => {
    const trek = await accountOf('Trek Nepal');
    const other = await accountOf('Annapurna Holidays');
    await call(setAccountPlans, { companyAccountId: trek, ratePlanIds: [ids.agt] });
    await call(setAccountPlans, { companyAccountId: other, ratePlanIds: [ids.agt] });
    const trekMember = await member(trek, 'user_trek', 'res@trek.example');
    const otherMember = await member(other, 'user_other', 'res@annapurna.example');
    partner('user_trek');
    const mine = await portal(bookAsPartner, trekMember, stay(1));
    partner('user_other');
    const theirs = await portal(bookAsPartner, otherMember, stay(1));
    // A staff booking with no account at all
    await systemTransaction(db(), tx => tx.update(reservation).set({ companyAccountId: null }).where(eq(reservation.id, theirs.data.reservationId)));
    await systemTransaction(db(), tx => tx.update(reservation).set({ companyAccountId: other }).where(eq(reservation.id, theirs.data.reservationId)));

    const seen = await asPartner(trek, async tx => ({
      reservations: (await tx.select({ id: reservation.id }).from(reservation)).map(r => r.id),
      accounts: (await tx.select({ name: companyAccount.name }).from(companyAccount)).map(a => a.name),
      members: (await tx.select({ email: partnerMember.email }).from(partnerMember)).map(m => m.email),
    }));

    expect(seen).toEqual({ reservations: [mine.data.reservationId], accounts: ['Trek Nepal'], members: ['res@trek.example'] });

    // Staff see everything
    const staffSees = await tenantTransaction(db(), { orgId: ORG }, async tx => (await tx.select({ id: reservation.id }).from(reservation)).length);

    expect(staffSees).toBe(2);

    // Writing as another account is refused by the database, not only by the code
    const code = (error: unknown) => (error as { cause?: { code?: string } }).cause?.code;

    await expect(asPartner(trek, tx => tx.update(reservation).set({ specialRequests: 'x' }).where(eq(reservation.id, theirs.data.reservationId)).returning({ id: reservation.id })))
      .resolves
      .toEqual([]);
    await expect(asPartner(trek, tx => tx.update(reservation).set({ companyAccountId: other }).where(eq(reservation.id, mine.data.reservationId))))
      .rejects
      .toSatisfy(error => code(error) === '42501');
  });

  it('bills an agency gross, credits its commission on room revenue before tax, and writes it off when the net is paid', async () => {
    const trek = await accountOf('Trek Nepal');
    await call(setAccountPlans, { companyAccountId: trek, ratePlanIds: [ids.agt] });
    const memberId = await member(trek, 'user_trek', 'res@trek.example');
    partner('user_trek');
    const booked = await portal(bookAsPartner, memberId, stay(1));
    staff();
    const version = async () => (await db().select({ version: reservation.version }).from(reservation).where(eq(reservation.id, booked.data.reservationId)))[0]!.version;

    expect((await call(checkIn, { reservationId: booked.data.reservationId, version: await version(), roomId: ids.room101, purposeOfVisit: 'Tourism', arrivedFrom: 'Kathmandu', nextDestination: 'Chitwan', cardSigned: true, idScanKeys: [], roomNotReady: null })).ok).toBe(true);

    const [w1] = await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, booked.data.reservationId));
    // The room: 8,000 + 10 % service + 13 % VAT on both = 9,944; the minibar isn't room revenue: 1,000 + VAT = 1,130
    await call(postCharge, { folioId: w1!.id, chargeCodeId: codes.ROOM, quantity: 1, unitPrice: '8000', taxInclusive: false, description: null });
    await call(postCharge, { folioId: w1!.id, chargeCodeId: codes.MISC, quantity: 1, unitPrice: '1000', taxInclusive: false, description: null });

    expect((await call(checkOut, { reservationId: booked.data.reservationId, version: await version(), settleWithBalance: false })).ok).toBe(true);

    const [item] = await db().select().from(arItem);

    // Gross on the account; 10 % of the 8,000 room revenue before tax credited
    expect(item).toMatchObject({ companyAccountId: trek, amountMinor: 11_074_00n, commissionMinor: 800_00n });

    const statement = await tenantTransaction(db(), { orgId: ORG }, tx => loadStatement(tx, scope(), trek, TODAY));

    expect(statement!.data).toMatchObject({ commissionMinor: '80000', items: [expect.objectContaining({ amountMinor: '1107400', openMinor: '1107400', creditMinor: '80000' })], aging: expect.objectContaining({ total: '1107400' }) });

    // The agency pays the net, not the gross
    expect(await call(recordArPayment, { companyAccountId: trek, method: 'bank', amount: '11074', reference: 'NIC-9', allocations: null }))
      .toMatchObject({ ok: false, error: { fieldErrors: { amount: ['over_balance', '10274.00'] } } });

    const paid = await call(recordArPayment, { companyAccountId: trek, method: 'bank', amount: '10274', reference: 'NIC-9', allocations: null });

    expect(paid).toMatchObject({ ok: true, data: { amountMinor: '1027400', commissionMinor: '80000' } });

    const commissions = (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, '5300'))))[0]!.id;

    expect(await db().select({ amount: arWriteOff.amountMinor, commission: arWriteOff.commission, accountId: arWriteOff.accountId }).from(arWriteOff)).toEqual([{ amount: 800_00n, commission: true, accountId: commissions }]);
    expect((await db().select({ net: sql<string>`coalesce(sum(${journalLine.debitMinor} - ${journalLine.creditMinor}), 0)::text` }).from(journalLine).where(eq(journalLine.accountId, commissions)))[0]!.net).toBe('80000');

    // Settled: nothing open, nothing to credit
    const after = await tenantTransaction(db(), { orgId: ORG }, tx => loadStatement(tx, scope(), trek, TODAY));

    expect(after!.data).toMatchObject({ items: [], commissionMinor: '0' });
  });
});
