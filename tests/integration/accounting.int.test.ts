import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { changeTaxRate, createAccount, createChargeCode, createTaxCode, seedAccountingDefaults, updateAccount, updateChargeCode, updateTaxCode } from '@/features/accounting/actions';
import { getAccountingSetup } from '@/features/accounting/queries';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { createProperty } from '@/features/tenancy/actions';
import { account, chargeCode, organization, orgMember, property, propertyMember, ratePlan, ratePrice, roomType, roomTypeInventory, taxCode, taxRule } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Accounting setup end to end (Unit 4.1): seeding on property creation and on request, quotes taxed by
// the room charge code, tax rate changes by date, charge codes with slabs, and the database's guards.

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

async function pgCode(promise: Promise<unknown>) {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

describe('accounting setup (Unit 4.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '' };
  const as = (userId: string, orgRole = 'org:member') => {
    h.session = { userId, orgId: ORG, orgRole };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const search = async (arrival = day(0), departure = day(2)) => {
    const result = await searchAvailability(await requireTenant('pokhara'), { arrival, departure, adults: 2, children: 0 });
    if (!result.ok) {
      throw new Error('search refused');
    }
    return result.types[0]!.plans[0]!.quote;
  };
  const accountId = async (code: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, code))))[0]!.id;
  const chargeId = async (code: string) => (await db().select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids.pokhara), eq(chargeCode.code, code))))[0]!.id;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values([['user_owner', 'org:admin'], ['user_acc', 'org:member'], ['user_fd', 'org:member']].map(([userId, clerkRole]) => ({ orgId: ORG, userId: userId!, clerkRole: clerkRole!, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      // Created before Unit 4.1: no accounting setup yet
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_acc', role: 'accountant', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: type!.id, stayDate: day(i), physical: 5 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      await tx.insert(ratePrice).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: plan!.id, roomTypeId: type!.id, stayDate: day(i), amountMinor: 5_000_00n })));
    });
    as('user_acc');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('seeds the chart of accounts, charge codes and Nepal taxes when a property is created (FR-1.3)', async () => {
    as('user_owner', 'org:admin');
    const created = await (createProperty as (c: object) => Promise<Result>)({
      idempotencyKey: crypto.randomUUID(),
      input: { name: 'Kathmandu', slug: 'kathmandu', currency: 'NPR', timezone: 'Asia/Kathmandu', fiscalCalendar: 'nepal', country: 'NP', checkinTime: '14:00', checkoutTime: '12:00', nightAuditTime: '', taxId: '', address: { line1: '', city: '', district: '', province: '', postalCode: '' } },
    });

    expect(created.ok).toBe(true);

    const propertyId = created.data.id as string;
    const accounts = await db().select({ code: account.code, systemKey: account.systemKey }).from(account).where(eq(account.propertyId, propertyId));
    const charges = await db().select({ code: chargeCode.code, systemKey: chargeCode.systemKey }).from(chargeCode).where(eq(chargeCode.propertyId, propertyId));
    const taxes = await db().select({ code: taxCode.code, rateBps: taxCode.rateBps, compoundOrder: taxCode.compoundOrder, validFrom: taxCode.validFrom }).from(taxCode).where(eq(taxCode.propertyId, propertyId));

    // 22 until Unit 15.1 added Input VAT, Inventory, TDS payable, Cash over and short and 11 expense accounts
    expect(accounts).toHaveLength(37);
    expect(accounts.map(a => a.code)).toEqual(expect.arrayContaining(['1200', '1300', '2200', '2300', '5110', '5400', '5990']));
    expect(accounts.filter(a => a.systemKey).map(a => a.systemKey).sort()).toEqual(['advance_deposits', 'bank', 'card_clearing', 'cash', 'city_ledger', 'guest_ledger', 'rounding', 'wallet_clearing']);
    expect(charges.map(c => c.code).sort()).toEqual(['BEV', 'CXL', 'EVENT_CXL', 'EVENT_EXTRA', 'EVENT_PKG', 'FOOD', 'HALL', 'LAUNDRY', 'MINIBAR', 'MISC', 'ROOM']);
    expect(charges.find(c => c.code === 'ROOM')!.systemKey).toBe('room');
    expect(charges.find(c => c.code === 'CXL')!.systemKey).toBe('cancellation_fee');
    expect(taxes.sort((a, b) => a.compoundOrder - b.compoundOrder)).toEqual([
      { code: 'SC', rateBps: 1000, compoundOrder: 1, validFrom: null },
      { code: 'VAT', rateBps: 1300, compoundOrder: 2, validFrom: null },
    ]);
    expect(await db().select().from(taxRule).where(eq(taxRule.propertyId, propertyId))).toHaveLength(19);
  });

  it('quotes show taxes once the property is set up: NPR 5,000 + SC 500 + VAT 715 a night', async () => {
    expect(await search()).toMatchObject({ ok: true, subtotalMinor: 10_000_00n, totalMinor: 10_000_00n, taxes: [] });

    as('user_fd');

    expect(await call(seedAccountingDefaults, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');

    expect(await call(seedAccountingDefaults, {})).toMatchObject({ ok: true, data: { seeded: true } });
    expect(await call(seedAccountingDefaults, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { accounts: ['exist'] } } });

    const quoted = await search();

    expect(quoted).toMatchObject({ ok: true, subtotalMinor: 10_000_00n, totalMinor: 12_430_00n });
    expect(quoted.ok && quoted.taxes.map(t => [t.code, t.baseMinor, t.amountMinor])).toEqual([['SC', 10_000_00n, 1_000_00n], ['VAT', 11_000_00n, 1_430_00n]]);
  });

  it('changes a rate from a date on: the old rate before, the new one after, same charge codes', async () => {
    await call(seedAccountingDefaults, {});

    expect(await call(changeTaxRate, { end: false, code: 'VAT', from: day(-1), kind: 'percent', percent: '15', amount: null, inclusive: false, compoundOrder: 2 })).toMatchObject({ ok: false, error: { fieldErrors: { from: ['past'] } } });
    expect((await call(changeTaxRate, { end: false, code: 'VAT', from: day(1), kind: 'percent', percent: '15', amount: null, inclusive: false, compoundOrder: 2 })).ok).toBe(true);
    // Only after the new version starts
    expect(await call(changeTaxRate, { end: false, code: 'VAT', from: day(1), kind: 'percent', percent: '14', amount: null, inclusive: false, compoundOrder: 2 })).toMatchObject({ ok: false, error: { fieldErrors: { from: ['before_current'] } } });

    const quoted = await search(day(0), day(2));

    expect(quoted.ok && quoted.taxes.map(t => [t.code, t.rateBps, t.amountMinor])).toEqual([['SC', 1000, 1_000_00n], ['VAT', 1300, 715_00n], ['VAT', 1500, 825_00n]]);

    const setup = await getAccountingSetup(await requireTenant('pokhara'));

    expect(setup.taxCodes.find(t => t.code === 'VAT')!.versions.map(v => [v.rateBps, v.validFrom, v.validTo])).toEqual([[1300, null, day(1)], [1500, day(1), null]]);
    expect(setup.chargeCodes.find(c => c.code === 'MISC')!.taxes).toEqual([{ code: 'VAT', slabMinMinor: null, slabMaxMinor: null }]);

    // Stop charging service charge from day 3
    expect((await call(changeTaxRate, { end: true, code: 'SC', from: day(3) })).ok).toBe(true);
    expect(await call(changeTaxRate, { end: true, code: 'SC', from: day(4) })).toMatchObject({ ok: false, error: { fieldErrors: { from: ['ended'] } } });

    const later = await search(day(3), day(4));

    expect(later.ok && later.taxes.map(t => t.code)).toEqual(['VAT']);
  });

  it('adds a tax with slabs to a charge code, and refuses overlaps, unknown taxes and the wrong account', async () => {
    await call(seedAccountingDefaults, {});
    const vatPayable = await accountId('2100');
    const otherRevenue = await accountId('4300');

    expect(await call(createTaxCode, { code: 'lux', name: 'Luxury tax', accountId: vatPayable, kind: 'percent', percent: '5', amount: null, inclusive: false, compoundOrder: 1 })).toMatchObject({ ok: true });
    expect(await call(createTaxCode, { code: 'LUX', name: 'Again', accountId: vatPayable, kind: 'percent', percent: '5', amount: null, inclusive: false, compoundOrder: 1 })).toMatchObject({ ok: false, error: { fieldErrors: { code: ['taken'] } } });
    expect(await call(createTaxCode, { code: 'TOUR', name: 'Tourism', accountId: otherRevenue, kind: 'fixed_per_person', percent: null, amount: '100', inclusive: false, compoundOrder: 1 })).toMatchObject({ ok: false, error: { fieldErrors: { accountId: ['type'] } } });

    const spa = { code: 'SPA', name: 'Spa', category: 'misc', revenueAccountId: otherRevenue };

    expect(await call(createChargeCode, { ...spa, taxes: [{ code: 'LUX', slabMin: '5000', slabMax: '' }, { code: 'LUX', slabMin: '8000', slabMax: '' }] })).toMatchObject({ ok: false, error: { fieldErrors: { 'taxes.1.slabMin': ['overlap'] } } });
    expect(await call(createChargeCode, { ...spa, taxes: [{ code: 'NOPE', slabMin: '', slabMax: '' }] })).toMatchObject({ ok: false, error: { fieldErrors: { 'taxes.0.code': ['not_found'] } } });
    expect(await call(createChargeCode, { ...spa, revenueAccountId: vatPayable, taxes: [] })).toMatchObject({ ok: false, error: { fieldErrors: { revenueAccountId: ['type'] } } });
    expect((await call(createChargeCode, { ...spa, taxes: [{ code: 'LUX', slabMin: '5000', slabMax: '' }, { code: 'VAT', slabMin: '', slabMax: '' }] })).ok).toBe(true);

    const setup = await getAccountingSetup(await requireTenant('pokhara'));

    expect(setup.chargeCodes.find(c => c.code === 'SPA')!.taxes).toEqual([{ code: 'LUX', slabMinMinor: '500000', slabMaxMinor: null }, { code: 'VAT', slabMinMinor: null, slabMaxMinor: null }]);

    // Replacing the taxes
    const spaId = await chargeId('SPA');

    expect((await call(updateChargeCode, { id: spaId, ...spa, isActive: true, name: 'Spa and wellness', taxes: [] })).ok).toBe(true);
    expect((await getAccountingSetup(await requireTenant('pokhara'))).chargeCodes.find(c => c.code === 'SPA')).toMatchObject({ name: 'Spa and wellness', taxes: [] });
    // The room charge code stays on
    expect(await call(updateChargeCode, { id: await chargeId('ROOM'), name: 'Room', category: 'room', revenueAccountId: await accountId('4000'), isActive: false, taxes: [] })).toMatchObject({ ok: false, error: { fieldErrors: { isActive: ['system'] } } });
    expect((await call(updateTaxCode, { code: 'VAT', name: 'Value added tax', accountId: vatPayable })).ok).toBe(true);
  });

  it('keeps accounts that postings rely on switched on', async () => {
    await call(seedAccountingDefaults, {});

    expect(await call(createAccount, { code: '4000', name: 'Dup', type: 'revenue' })).toMatchObject({ ok: false, error: { fieldErrors: { code: ['taken'] } } });
    expect(await call(updateAccount, { id: await accountId('1100'), name: 'Guest ledger', isActive: false })).toMatchObject({ ok: false, error: { fieldErrors: { isActive: ['system'] } } });
    expect(await call(updateAccount, { id: await accountId('4000'), name: 'Room revenue', isActive: false })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { isActive: ['in_use'], usedBy: ['ROOM'] } } });
    expect(await call(updateAccount, { id: await accountId('2100'), name: 'VAT payable', isActive: false })).toMatchObject({ ok: false, error: { fieldErrors: { usedBy: ['VAT'] } } });

    const created = await call(createAccount, { code: '4500', name: 'Spa revenue', type: 'revenue' });

    expect(created.ok).toBe(true);
    expect((await call(updateAccount, { id: created.data.id, name: 'Spa', isActive: false })).ok).toBe(true);
  });

  it('refuses overlapping tax versions and slabs in the database itself', async () => {
    await call(seedAccountingDefaults, {});
    const [vat] = await db().select().from(taxCode).where(and(eq(taxCode.propertyId, ids.pokhara), eq(taxCode.code, 'VAT')));
    const scope = { orgId: ORG, propertyId: ids.pokhara };

    expect(await pgCode(db().insert(taxCode).values({ ...scope, code: 'VAT', name: 'VAT', kind: 'percent', rateBps: 1500, accountId: vat!.accountId, validFrom: day(5) }))).toBe('23P01');

    const misc = await chargeId('MISC');
    await db().insert(taxRule).values({ ...scope, chargeCodeId: misc, taxCodeId: vat!.id, slabMinMinor: 1_000_00n, slabMaxMinor: 2_000_00n }).catch(() => undefined);

    expect(await pgCode(db().insert(taxRule).values({ ...scope, chargeCodeId: misc, taxCodeId: vat!.id, slabMinMinor: 1_500_00n }))).toBe('23P01');
    expect(await pgCode(db().insert(taxCode).values({ ...scope, code: 'BAD', name: 'Both', kind: 'percent', rateBps: 100, amountMinor: 5n, accountId: vat!.accountId }))).toBe('23514');
  });
});
