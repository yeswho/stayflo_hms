import type { TestDb } from '@tests/support/db';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { runAuditStep, runScheduledAudit, tickAudits } from '@/features/night-audit';
import { retryAudit, startAudit } from '@/features/night-audit/actions';
import { auditLog, businessDay, cashCount, chargeCode, dailyStat, folio, folioPosting, guest, hkTask, nightAuditAck, nightAuditRun, nightAuditStep, organization, orgMember, outbox, property, propertyMember, ratePlan, reservation, reservationNight, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { runJob } from '@/workers/runJob';

// Night audit run (Unit 4.10, FR-14.2, FR-14.4, FR-6.5): a full audit on fixtures (no-show and its fee, room
// charges with taxes, journal, statistics, the day closed and the date advanced), a step that fails mid-way
// and is retried without duplicate postings, and postings refused while auditing and on a closed day.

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

describe('night audit run (Unit 4.10)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const pgCode = (p: Promise<unknown>) => p.then(() => null, (e: any) => e?.cause?.code ?? e?.code);

  /** Delivers the queued audit steps as the worker would (relay → runJob), until none is left. */
  const drain = async () => {
    for (let round = 0; round < 20; round++) {
      const rows = await systemTransaction(db(), tx => tx.select().from(outbox).where(and(inArray(outbox.topic, ['night_audit.step', 'night_audit.scheduled']), isNull(outbox.dispatchedAt))).orderBy(asc(outbox.createdAt)));
      if (rows.length === 0) {
        return;
      }
      for (const row of rows) {
        await systemTransaction(db(), tx => tx.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)));
        await runJob(db(), { id: row.id, topic: row.topic, orgId: row.orgId, payload: row.payload, maxAttempts: 3 }, (row.topic === 'night_audit.step' ? runAuditStep : runScheduledAudit) as JobHandler);
      }
    }
    throw new Error('the audit kept queueing steps');
  };
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara! });
  const asTenant = <T>(fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(db(), scope(), fn);
  const steps = (runId: string) => db().select().from(nightAuditStep).where(eq(nightAuditStep.runId, runId));
  const auditPostings = () => db().select().from(folioPosting).where(eq(folioPosting.source, 'night_audit')).orderBy(asc(folioPosting.createdAt));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_na', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { ...s, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const rooms = await tx.insert(room).values(['101', '102', '103', '104'].map(number => ({ ...s, roomTypeId: type!.id, number, hkStatus: 'clean' as const }))).returning({ id: room.id, number: room.number });
      const roomId = (n: string) => rooms.find(r => r.number === n)!.id;
      // 104 is out of order tonight: not available to sell
      await tx.insert(roomAssignment).values({ ...s, roomId: roomId('104'), kind: 'block', blockType: 'out_of_order', blockReason: 'Leaking pipe', startDate: day(-1), endDate: day(3) });
      await tx.insert(roomTypeInventory).values([
        { ...s, roomTypeId: type!.id, stayDate: TODAY, physical: 4, outOfOrder: 1, sold: 3 },
        { ...s, roomTypeId: type!.id, stayDate: day(1), physical: 4, outOfOrder: 1, sold: 2 },
      ]);
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const at = new Date('2026-12-06T10:00:00Z');
      const book = async (no: string, status: 'confirmed' | 'checked_in', arrival: string, departure: string, nightly: bigint, roomNo: string | null) => {
        const [row] = await tx.insert(reservation).values({ ...s, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival, departure, adults: 2, status, source: 'phone', ...(status === 'checked_in' && { checkedInAt: at }) }).returning({ id: reservation.id });
        const nights = [];
        for (let d = arrival; d < departure; d = addDays(d, 1)) {
          nights.push({ ...s, reservationId: row!.id, stayDate: d, ratePlanId: plan!.id, amountMinor: nightly, quotedMinor: nightly, currency: 'NPR' });
        }
        await tx.insert(reservationNight).values(nights);
        await tx.insert(folio).values({ ...s, reservationId: row!.id, payeeName: 'Asha Gurung' });
        if (roomNo) {
          await tx.insert(roomAssignment).values({ ...s, roomId: roomId(roomNo), kind: 'reservation', reservationId: row!.id, startDate: arrival, endDate: departure });
        }
        return row!.id;
      };
      ids.inHouse = await book('R-1', 'checked_in', day(-1), day(1), 5000_00n, '101');
      ids.noShow = await book('R-2', 'confirmed', TODAY, day(2), 4000_00n, null);
      ids.arrived = await book('R-3', 'checked_in', TODAY, day(1), 3000_00n, '102');
      // The drawer is counted for the day (Unit 15.3 added it to the pre-checks)
      await tx.insert(cashCount).values({ ...s, businessDate: TODAY, openingMinor: 0n, cashInMinor: 0n, cashOutMinor: 0n, bankedMinor: 0n, expectedMinor: 0n, countedMinor: 0n, differenceMinor: 0n, countedBy: 'user_na' });
    });
    as('user_na');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  const acknowledgeNoShow = () => systemTransaction(db(), tx => tx.insert(nightAuditAck).values({ ...scope(), businessDate: TODAY, check: 'arrival', itemId: ids.noShow!, acknowledgedBy: 'user_na' }));

  it('runs the six steps: no-show, room charges, journal, statistics, then closes the day', async () => {
    await acknowledgeNoShow();
    const started = await call(startAudit, {});

    expect(started).toMatchObject({ ok: true });

    const runId = started.data.runId as string;

    // Auditing: the day is paused for everyone but the audit
    expect((await db().select().from(businessDay).where(eq(businessDay.businessDate, TODAY)))[0]!.status).toBe('auditing');

    const [food] = await db().select({ id: chargeCode.id }).from(chargeCode).where(eq(chargeCode.code, 'FOOD'));
    const [window] = await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, ids.inHouse!));
    const charge = (businessDate: string) => ({ ...scope(), folioId: window!.id, businessDate, kind: 'charge' as const, chargeCodeId: food!.id, unitAmountMinor: 100_00n, amountMinor: 100_00n, currency: 'NPR', description: 'Food', createdBy: 'user_fd' });

    expect(await pgCode(asTenant(tx => tx.insert(folioPosting).values(charge(TODAY))))).toBe('SF002');

    await drain();

    const [run] = await db().select().from(nightAuditRun).where(eq(nightAuditRun.id, runId));

    expect(run).toMatchObject({ status: 'succeeded', error: null, trigger: 'manual', startedBy: 'user_na' });
    expect((await steps(runId)).every(st => st.status === 'succeeded' && st.attempts === 1)).toBe(true);

    // 1. No-show, with the non-refundable plan's fee (both nights) plus VAT, posted on the audited day
    const [noShow] = await db().select().from(reservation).where(eq(reservation.id, ids.noShow!));

    expect(noShow).toMatchObject({ status: 'no_show', cancellationFeeMinor: 8000_00n });

    const fee = await db().select().from(folioPosting).where(eq(folioPosting.source, 'cancellation'));

    expect(fee.map(f => [f.kind, f.amountMinor, f.businessDate])).toEqual([['charge', 8000_00n, TODAY], ['tax', 1040_00n, TODAY]]);
    expect((await db().select().from(roomTypeInventory).orderBy(asc(roomTypeInventory.stayDate))).map(i => i.sold)).toEqual([2, 1]);

    // 2. Room charges for the two guests in house: room, service charge 10%, VAT 13% on both
    const posted = await auditPostings();

    expect(posted.map(p => [p.kind, p.amountMinor, p.description])).toEqual([
      ['charge', 5000_00n, 'Room · 101'],
      ['tax', 500_00n, 'Service charge'],
      ['tax', 715_00n, 'VAT'],
      ['charge', 3000_00n, 'Room · 102'],
      ['tax', 300_00n, 'Service charge'],
      ['tax', 429_00n, 'VAT'],
    ]);

    const tonight = await db().select().from(reservationNight).where(eq(reservationNight.stayDate, TODAY));

    expect(tonight.find(n => n.reservationId === ids.inHouse)!.postedPostingId).toBe(posted[0]!.id);
    expect(tonight.find(n => n.reservationId === ids.noShow)!.postedPostingId).toBeNull();

    // 3. Every posting of the day is journaled
    expect(await db().select().from(folioPosting).where(isNull(folioPosting.journalEntryId))).toEqual([]);

    // 4. Statistics: 3 rooms to sell (104 out of order), 2 sold for NPR 8,000
    expect((await db().select().from(dailyStat))[0]).toMatchObject({
      businessDate: TODAY,
      roomsAvailable: 3,
      roomsSold: 2,
      roomRevenueMinor: 8000_00n,
      occupancyBps: 6667,
      adrMinor: 4000_00n,
      revparMinor: 266667n,
      arrivals: 1,
      departures: 0,
      noShows: 1,
    });

    // 5. The day is closed, the date moved on, the next day open with its housekeeping tasks
    expect((await db().select().from(property))[0]!.currentBusinessDate).toBe(day(1));
    expect((await db().select().from(businessDay).orderBy(asc(businessDay.businessDate))).map(d => [d.businessDate, d.status])).toEqual([[TODAY, 'closed'], [day(1), 'open']]);
    expect((await db().select().from(hkTask)).map(t => [t.businessDate, t.type]).sort()).toEqual([[day(1), 'departure'], [day(1), 'departure']]);

    // Postings on the closed day are refused; tomorrow's go through
    expect(await pgCode(asTenant(tx => tx.insert(folioPosting).values(charge(TODAY))))).toBe('23514');
    await expect(asTenant(tx => tx.insert(folioPosting).values(charge(day(1))))).resolves.toBeDefined();

    // A step delivered twice does nothing the second time
    expect(await runJob(db(), { id: crypto.randomUUID(), topic: 'night_audit.step', orgId: ORG, payload: { propertyId: ids.pokhara, runId, step: 'room_charges' }, maxAttempts: 3 }, runAuditStep as JobHandler))
      .toMatchObject({ status: 'succeeded', result: { skipped: 'succeeded' } });
    expect(await auditPostings()).toHaveLength(6);
  });

  it('resumes at the failed step after a crash mid step 2, without posting a night twice', async () => {
    await acknowledgeNoShow();
    // The second room charge fails after the first was posted
    await systemTransaction(db(), tx => tx.execute(sql.raw(`
      CREATE FUNCTION test_crash() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.source = 'night_audit' AND NEW.description = 'Room · 102' THEN RAISE EXCEPTION 'worker lost the database'; END IF;
        RETURN NEW;
      END $$`)).then(() => tx.execute(sql.raw('CREATE TRIGGER test_crash BEFORE INSERT ON folio_posting FOR EACH ROW EXECUTE FUNCTION test_crash()'))));
    const { data } = await call(startAudit, {});
    await drain();

    const [run] = await db().select().from(nightAuditRun).where(eq(nightAuditRun.id, data.runId));
    const byStep = Object.fromEntries((await steps(data.runId)).map(st => [st.step, st]));

    expect(run).toMatchObject({ status: 'failed', error: 'worker lost the database' });
    expect(byStep.no_shows).toMatchObject({ status: 'succeeded' });
    expect(byStep.room_charges).toMatchObject({ status: 'failed', attempts: 1, error: 'worker lost the database' });
    expect(byStep.journal).toMatchObject({ status: 'pending' });
    // The failed step left nothing behind; the day waits in `auditing`
    expect(await auditPostings()).toEqual([]);
    expect((await db().select().from(businessDay))[0]!.status).toBe('auditing');
    expect((await db().select().from(property))[0]!.currentBusinessDate).toBe(TODAY);

    await systemTransaction(db(), tx => tx.execute(sql.raw('DROP TRIGGER test_crash ON folio_posting')));

    expect(await call(retryAudit, { runId: data.runId })).toMatchObject({ ok: true, data: { step: 'room_charges' } });

    await drain();

    const after = Object.fromEntries((await steps(data.runId)).map(st => [st.step, st]));

    expect((await db().select().from(nightAuditRun))[0]!.status).toBe('succeeded');
    expect(after.no_shows!.attempts).toBe(1);
    expect(after.room_charges).toMatchObject({ status: 'succeeded', attempts: 2, error: null });
    expect((await auditPostings()).filter(p => p.kind === 'charge').map(p => p.description)).toEqual(['Room · 101', 'Room · 102']);
    // The no-show fee once, too
    expect((await db().select().from(folioPosting).where(eq(folioPosting.source, 'cancellation'))).filter(p => p.kind === 'charge')).toHaveLength(1);
    expect((await db().select().from(property))[0]!.currentBusinessDate).toBe(day(1));
  });

  it('starts only when the pre-checks are clear, once, for night auditors', async () => {
    expect(await call(startAudit, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { prechecks: ['1'] } } });

    await acknowledgeNoShow();
    as('user_fd');

    expect(await call(startAudit, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_na');
    const { data } = await call(startAudit, {});

    // The day is auditing now: no second run, nothing to retry
    expect(await call(startAudit, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await call(retryAudit, { runId: data.runId })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { runId: ['pending'] } } });
    expect(await db().select().from(nightAuditRun)).toHaveLength(1);
  });

  it('refuses to close a business date that has not begun at the property, and closes it once it has', async () => {
    await acknowledgeNoShow();
    as('user_na');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // 23:45 on 6 Dec in Kathmandu (+05:45): the business date, 7 Dec, is still tomorrow there
      vi.setSystemTime(new Date('2026-12-06T18:00:00Z'));

      expect(await call(startAudit, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { businessDate: ['future', '2026-12-06'] } } });
      expect(await db().select().from(nightAuditRun)).toHaveLength(0);
      expect(await db().select().from(outbox).where(eq(outbox.topic, 'night_audit.step'))).toHaveLength(0);

      // 00:15 on 7 Dec there (18:30 UTC on the 6th): the day has begun, so it may be closed
      vi.setSystemTime(new Date('2026-12-06T18:30:00Z'));

      expect(await call(startAudit, {})).toMatchObject({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs on schedule at the property\'s local time, acknowledging what is open and flagging it (FR-14.3)', async () => {
    // 02:00 in Kathmandu: the morning after the business date, 20:15 UTC
    await systemTransaction(db(), tx => tx.update(property).set({ nightAuditTime: '02:00', timezone: 'Asia/Kathmandu' }));
    const tick = (at: string) => {
      vi.setSystemTime(new Date(at));
      return runJob(db(), { id: crypto.randomUUID(), topic: 'night_audit.tick', orgId: null, payload: {}, maxAttempts: 3 }, tickAudits as JobHandler);
    };
    const queued = () => db().select().from(outbox).where(eq(outbox.topic, 'night_audit.scheduled'));

    try {
      expect(await tick('2026-12-07T20:14:00Z')).toMatchObject({ result: { due: 0 } });
      expect(await tick('2026-12-07T20:15:00Z')).toMatchObject({ result: { due: 1 } });

      // Each minute's tick finds it due again; the outbox keeps one start per property and date
      await tick('2026-12-07T20:16:00Z');
    } finally {
      vi.useRealTimers();
    }

    expect(await queued()).toHaveLength(1);
    expect((await queued())[0]!.payload).toEqual({ propertyId: ids.pokhara, businessDate: TODAY });

    await drain();

    const [run] = await db().select().from(nightAuditRun);

    expect(run).toMatchObject({ trigger: 'scheduled', startedBy: 'system', status: 'succeeded', autoAcknowledged: 1 });
    expect(await db().select({ by: nightAuditAck.acknowledgedBy, note: nightAuditAck.note, itemId: nightAuditAck.itemId }).from(nightAuditAck))
      .toEqual([{ by: 'system', note: 'Auto-acknowledged by the scheduled audit', itemId: ids.noShow }]);
    expect((await db().select().from(reservation).where(eq(reservation.id, ids.noShow!)))[0]!.status).toBe('no_show');
    expect((await db().select().from(property))[0]!.currentBusinessDate).toBe(day(1));

    // Done by the system, not a person
    const starts = await db().select().from(auditLog).where(eq(auditLog.action, 'night_audit.start'));

    expect(starts).toEqual([expect.objectContaining({ actorType: 'system', actorUserId: 'system' })]);
  });

  it('leaves a day alone that was audited by hand, or has no scheduled time', async () => {
    vi.setSystemTime(new Date('2026-12-08T00:00:00Z'));
    try {
      expect(await runJob(db(), { id: crypto.randomUUID(), topic: 'night_audit.tick', orgId: null, payload: {}, maxAttempts: 3 }, tickAudits as JobHandler)).toMatchObject({ result: { due: 0 } });

      await systemTransaction(db(), tx => tx.update(property).set({ nightAuditTime: '02:00' }));
      await acknowledgeNoShow();
      await call(startAudit, {});

      expect(await runJob(db(), { id: crypto.randomUUID(), topic: 'night_audit.tick', orgId: null, payload: {}, maxAttempts: 3 }, tickAudits as JobHandler)).toMatchObject({ result: { due: 0 } });
      // A start queued just before the manual one finds the day auditing
      expect(await runJob(db(), { id: crypto.randomUUID(), topic: 'night_audit.scheduled', orgId: ORG, payload: { propertyId: ids.pokhara, businessDate: TODAY }, maxAttempts: 3 }, runScheduledAudit as JobHandler))
        .toMatchObject({ result: { skipped: 'auditing' } });
    } finally {
      vi.useRealTimers();
    }

    expect(await db().select().from(nightAuditRun)).toHaveLength(1);
  });
});
