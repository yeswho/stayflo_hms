import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { journalizeBusinessDate, seedAccounting } from '@/features/accounting';
import { deleteFxRate, fetchNrbRates, saveFxRate, saveGroupSettings } from '@/features/consolidation/actions';
import { fxNrbAll, fxNrbFetchWith } from '@/features/consolidation/jobs';
import { fakeNrb } from '@/features/consolidation/nrb';
import { consolidate } from '@/features/consolidation/service/consolidate';
import { createHouseAccount, postCharge } from '@/features/folio/actions';
import { businessDay, chargeCode, dailyStat, fxRate, groupSetting, organization, orgMember, outbox, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { daysBetween } from '@/utils/BusinessDate';

// Group consolidation (Unit 11.4, ADR-036, FR-23.4): a Kathmandu property in NPR and a Delhi one in INR,
// reported in one currency. Revenue and occupancy at the period's average rate; the trial balance with
// balances at the closing rate and revenue at each month's average, balanced by a translation line. A
// property without a rate is listed and left out. Rates by hand and from Nepal Rastra Bank (faked).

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

describe('group consolidation (Unit 11.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { kathmandu: '', delhi: '', bangkok: '' };
  const as = (userId: string, orgRole = 'org:member') => {
    h.session = { userId, orgId: ORG, orgRole };
  };
  const org = (fn: unknown, input: object) => (fn as (c: object) => Promise<Result>)({ idempotencyKey: crypto.randomUUID(), input });
  const slugOf = { kathmandu: 'kathmandu', delhi: 'delhi' } as const;
  const at = (where: keyof typeof slugOf) => (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: slugOf[where], propertyId: ids[where], idempotencyKey: crypto.randomUUID(), input });
  const setDate = (id: string, date: string) => systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: date }).where(eq(property.id, id)));
  /** A MISC charge on a new house account: VAT 13 % in Nepal, CGST + SGST 9 % each in India. */
  const charge = async (where: 'kathmandu' | 'delhi', amount: string) => {
    const call = at(where);
    const made = await call(createHouseAccount, { payeeName: 'Walk-in', payeePan: null });
    const [misc] = await db().select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids[where]), eq(chargeCode.code, 'MISC')));

    expect((await call(postCharge, { folioId: made.data.id, chargeCodeId: misc!.id, quantity: 1, unitPrice: amount, taxInclusive: false, description: null })).ok).toBe(true);
  };
  const journalize = (where: 'kathmandu' | 'delhi', date: string) =>
    tenantTransaction(db(), { orgId: ORG }, tx => journalizeBusinessDate(tx, { orgId: ORG, propertyId: ids[where] }, date, 'user_owner'));
  const rate = (rateDate: string, value: string, base = 'INR', quote = 'NPR') => org(saveFxRate, { rateDate, baseCurrency: base, quoteCurrency: quote, rate: value });
  const run = (from: string, to: string) => tenantTransaction(db(), { orgId: ORG }, tx => consolidate(tx, ORG, from, to));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values([['user_owner', 'org:admin'], ['user_gm', 'org:member']].map(([userId, clerkRole]) => ({ orgId: ORG, userId: userId!, displayName: userId!, clerkRole: clerkRole!, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const made = await tx.insert(property).values([
        { orgId: ORG, slug: 'kathmandu', name: 'Hotel Kathmandu', country: 'NP', currency: 'NPR', timezone: 'Asia/Kathmandu', currentBusinessDate: TODAY, createdAt: new Date('2026-01-01T00:00:00Z') },
        { orgId: ORG, slug: 'delhi', name: 'Hotel Delhi', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata', currentBusinessDate: '2026-11-20', createdAt: new Date('2026-02-01T00:00:00Z') },
        { orgId: ORG, slug: 'bangkok', name: 'Hotel Bangkok', country: 'TH', currency: 'THB', timezone: 'Asia/Bangkok', currentBusinessDate: TODAY, createdAt: new Date('2026-03-01T00:00:00Z') },
      ]).returning({ id: property.id, slug: property.slug });
      for (const p of made) {
        ids[p.slug as keyof typeof ids] = p.id;
      }
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.kathmandu, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' });
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.kathmandu });
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.delhi });
      await tx.insert(businessDay).values([ids.kathmandu, ids.delhi].map(propertyId => ({ orgId: ORG, propertyId, businessDate: '2026-12-06' })));
      await tx.insert(dailyStat).values([
        { orgId: ORG, propertyId: ids.kathmandu, businessDate: '2026-12-06', roomsAvailable: 10, roomsSold: 6, roomRevenueMinor: 30_000_00n, occupancyBps: 6000, adrMinor: 5_000_00n, revparMinor: 3_000_00n, arrivals: 0, departures: 0, noShows: 0 },
        { orgId: ORG, propertyId: ids.delhi, businessDate: '2026-12-06', roomsAvailable: 20, roomsSold: 10, roomRevenueMinor: 40_000_00n, occupancyBps: 5000, adrMinor: 4_000_00n, revparMinor: 2_000_00n, arrivals: 0, departures: 0, noShows: 0 },
      ]);
    });
    as('user_owner', 'org:admin');
    // Delhi earns INR 1,000 in November and INR 5,000 in December; Kathmandu NPR 10,000 in December
    await charge('delhi', '1000');
    await journalize('delhi', '2026-11-20');
    await setDate(ids.delhi, TODAY);
    await charge('delhi', '5000');
    await journalize('delhi', TODAY);
    await charge('kathmandu', '10000');
    await journalize('kathmandu', TODAY);
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('converts revenue and occupancy at the period\'s average rate, leaving out a property without one', async () => {
    expect((await rate('2026-11-15', '1.58')).ok).toBe(true);
    expect((await rate('2026-12-01', '1.60')).ok).toBe(true);
    expect((await rate('2026-12-03', '1.61')).ok).toBe(true);

    const report = await run('2026-12-01', TODAY);

    // Before any setting the group reports in its first property's currency
    expect(report.reportingCurrency).toBe('NPR');
    expect(report.missing).toEqual([{ propertyId: ids.bangkok, name: 'Hotel Bangkok', currency: 'THB' }]);
    // Delhi at the December average (1.60 + 1.61) / 2: INR 5,000 + 900 → NPR 8,025 + 1,444.50
    expect(report.revenue.rows).toEqual([
      expect.objectContaining({ name: 'Hotel Kathmandu', currency: 'NPR', netMinor: '1000000', taxMinor: '130000', rate: '1.000000', groupNetMinor: '1000000', groupTaxMinor: '130000', groupTotalMinor: '1130000' }),
      expect.objectContaining({ name: 'Hotel Delhi', currency: 'INR', netMinor: '500000', taxMinor: '90000', totalMinor: '590000', rate: '1.605000', groupNetMinor: '802500', groupTaxMinor: '144450', groupTotalMinor: '946950' }),
    ]);
    expect(report.revenue).toMatchObject({ netMinor: '1802500', taxMinor: '274450', totalMinor: '2076950' });
    // 16 of 30 rooms; NPR 30,000 + INR 40,000 × 1.605 = 94,200
    expect(report.occupancy).toMatchObject({ roomsAvailable: 30, roomsSold: 16, occupancyBps: 5333, roomRevenueMinor: '9420000', adrMinor: '588750', revparMinor: '314000' });
    expect(report.occupancy.rows[1]).toMatchObject({ name: 'Hotel Delhi', occupancyBps: 5000, roomRevenueMinor: '4000000', groupRoomRevenueMinor: '6420000' });
  });

  it('balances the consolidated trial balance with a translation difference', async () => {
    await rate('2026-11-15', '1.58');
    await rate('2026-12-01', '1.60');
    await rate('2026-12-03', '1.61');

    const { trialBalance } = await run('2026-12-01', TODAY);
    const line = (code: string) => trialBalance.rows.find(r => r.code === code);

    // Delhi's guest ledger INR 7,080 at the closing 1.61; its revenue INR 1,000 at November's 1.58 and 5,000 at December's 1.605
    expect(line('1100')).toMatchObject({ name: 'Guest ledger', type: 'asset', debitMinor: '2269880', creditMinor: '0' });
    expect(line('4300')).toMatchObject({ name: 'Other revenue', creditMinor: '1960500' });
    expect(line('2100')).toMatchObject({ name: 'VAT payable', creditMinor: '130000' });
    expect(line('2120')).toMatchObject({ name: 'CGST payable', creditMinor: '86940' });
    expect(line('2130')).toMatchObject({ name: 'SGST payable', creditMinor: '86940' });
    // 11,398.80 debit against 11,343.80 credit in Delhi: 55.00 more on the credit side
    expect(trialBalance).toMatchObject({ translationMinor: '-5500', debitMinor: '2269880', creditMinor: '2269880' });
  });

  it('reports in another currency through the inverse rate', async () => {
    await rate('2026-12-01', '1.60');
    await rate('2026-12-03', '1.61');
    await systemTransaction(db(), tx => tx.update(property).set({ isActive: false }).where(eq(property.id, ids.bangkok)));

    expect((await org(saveGroupSettings, { reportingCurrency: 'inr', nrbFeed: false })).ok).toBe(true);

    const report = await run('2026-12-01', TODAY);

    expect(report).toMatchObject({ reportingCurrency: 'INR', missing: [] });
    // NPR 10,000 ÷ 1.605 = INR 6,230.53
    expect(report.revenue.rows[0]).toMatchObject({ name: 'Hotel Kathmandu', rate: '0.623053', groupNetMinor: '623053' });
    expect(report.revenue.rows[1]).toMatchObject({ name: 'Hotel Delhi', rate: '1.000000', groupNetMinor: '500000' });
    expect(report.trialBalance.debitMinor).toBe(report.trialBalance.creditMinor);
  });

  it('keeps one direction per day, replaces a day\'s rate, removes one, and is the org admin\'s only', async () => {
    expect((await rate('2026-12-01', '1.60')).ok).toBe(true);
    expect(await rate('2026-12-01', '0.625', 'NPR', 'INR')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { baseCurrency: ['reverse_exists'] } } });
    expect(await rate('2026-12-01', '1.6', 'INR', 'INR')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    const replaced = await rate('2026-12-01', '1.6025');

    expect(await db().select({ rate: fxRate.rate, source: fxRate.source }).from(fxRate)).toEqual([{ rate: '1.60250000', source: 'manual' }]);
    expect((await org(deleteFxRate, { id: replaced.data.id })).ok).toBe(true);
    expect(await db().select().from(fxRate)).toEqual([]);

    as('user_gm');

    expect(await rate('2026-12-01', '1.60')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await org(saveGroupSettings, { reportingCurrency: 'NPR', nrbFeed: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('fetches Nepal Rastra Bank\'s rates for the group\'s currencies, never over a manual rate', async () => {
    await rate('2026-12-01', '1.60');

    expect((await org(saveGroupSettings, { reportingCurrency: 'NPR', nrbFeed: true })).ok).toBe(true);

    // Switching the feed on fetches the last 31 days
    const [backfill] = await db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'fx.nrb_fetch'));
    const span = backfill!.payload as { from: string; to: string };

    expect(daysBetween(span.from, span.to)).toBe(30);

    const fetched = await tenantTransaction(db(), { orgId: ORG }, tx => fxNrbFetchWith(() => fakeNrb)({ tx, orgId: ORG, payload: { from: '2026-12-01', to: '2026-12-03' }, jobId: 'j1', attempt: 1 }));

    // INR is the only currency NRB quotes that the group uses (THB isn't in the fake feed)
    expect(fetched).toMatchObject({ stored: 2, currencies: ['INR', 'THB'] });
    expect(await db().select({ day: fxRate.rateDate, pair: fxRate.baseCurrency, rate: fxRate.rate, source: fxRate.source }).from(fxRate).orderBy(asc(fxRate.rateDate))).toEqual([
      { day: '2026-12-01', pair: 'INR', rate: '1.60000000', source: 'manual' },
      { day: '2026-12-02', pair: 'INR', rate: '1.60075000', source: 'nrb' },
      { day: '2026-12-03', pair: 'INR', rate: '1.60075000', source: 'nrb' },
    ]);

    // The nightly run queues one fetch per group with the feed on
    await systemTransaction(db(), tx => fxNrbAll({ tx, orgId: null, payload: {}, jobId: 'j2', attempt: 1 }));

    expect((await db().select({ org: outbox.orgId }).from(outbox).where(eq(outbox.topic, 'fx.nrb_fetch'))).length).toBe(2);
    expect(await org(fetchNrbRates, { from: '2026-11-01', to: '2026-12-07' })).toMatchObject({ ok: false, error: { fieldErrors: { from: ['too_long'] } } });
    expect((await org(fetchNrbRates, { from: '2026-11-07', to: '2026-12-07' })).ok).toBe(true);
    expect((await db().select().from(groupSetting))[0]).toMatchObject({ reportingCurrency: 'NPR', nrbFeed: true });
  });
});
