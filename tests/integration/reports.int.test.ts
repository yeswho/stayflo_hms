import type { TestDb } from '@tests/support/db';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { sheetCells, unzip } from '@tests/support/xlsx';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { runAuditStep } from '@/features/night-audit';
import { startAudit } from '@/features/night-audit/actions';
import { renderReportExport } from '@/features/reports';
import { downloadExport, exportNightAudit, exportReport } from '@/features/reports/actions';
import { getReports } from '@/features/reports/queries';
import { businessDay, companyAccount, folio, folioPosting, guest, nightAuditAck, organization, orgMember, outbox, payment, property, propertyMember, ratePlan, reportExport, reservation, reservationNight, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { runJob } from '@/workers/runJob';

// Reports and exports (Unit 4.11, FR-14.5, FR-12.3): each report's figures on an audited day, exports made
// by the job (storage stubbed), the night audit's own exports, and the download link.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  storage: true,
  stored: new Map<string, { body: Uint8Array; type: string }>(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
vi.mock('@/server/storage', () => ({
  storageConfigured: async () => h.storage,
  objectRef: async (key: string) => (h.storage ? key : null),
  keyPrefix: (scope: { orgId: string; propertyId: string }, kind: string) => `org/${scope.orgId}/property/${scope.propertyId}/${kind}/`,
  putObject: async (_scope: unknown, _kind: string, key: string, body: Uint8Array, type: string) => {
    h.stored.set(key, { body, type });
  },
  presignDownload: async (_scope: unknown, _kind: string, key: string, filename: string) => `https://files.test/${key}?as=${filename}`,
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('reports and exports (Unit 4.11)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const report = async (name: string, from = TODAY, to = TODAY) => (await getReports(await requireTenant('pokhara'), { report: name as 'tax', from, to })).table;

  /** Delivers queued jobs of these topics as the worker would. */
  const files = (key: string) => unzip(h.stored.get(key)!.body).get('xl/workbook.xml');
  const drain = async (topics: string[]) => {
    const handlers: Record<string, JobHandler> = { 'night_audit.step': runAuditStep as JobHandler, 'report.export': renderReportExport as JobHandler };
    for (let round = 0; round < 20; round++) {
      const rows = await systemTransaction(db(), tx => tx.select().from(outbox).where(and(inArray(outbox.topic, topics), isNull(outbox.dispatchedAt))).orderBy(asc(outbox.createdAt)));
      if (rows.length === 0) {
        return;
      }
      for (const row of rows) {
        await systemTransaction(db(), tx => tx.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)));
        await runJob(db(), { id: row.id, topic: row.topic, orgId: row.orgId, payload: row.payload, maxAttempts: 3 }, handlers[row.topic]!);
      }
    }
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.storage = true;
    h.stored.clear();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_na', 'user_hk'].map(userId => ({ orgId: ORG, userId, displayName: userId === 'user_na' ? 'Sita Rai' : 'Hari', clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { ...s, userId: 'user_hk', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const rooms = await tx.insert(room).values(['101', '102', '103', '104'].map(number => ({ ...s, roomTypeId: type!.id, number, hkStatus: 'clean' as const }))).returning({ id: room.id, number: room.number });
      const roomId = (n: string) => rooms.find(r => r.number === n)!.id;
      await tx.insert(roomAssignment).values({ ...s, roomId: roomId('104'), kind: 'block', blockType: 'out_of_order', blockReason: 'Leaking pipe', startDate: day(-1), endDate: day(3) });
      await tx.insert(roomTypeInventory).values([
        { ...s, roomTypeId: type!.id, stayDate: TODAY, physical: 4, outOfOrder: 1, sold: 3 },
        { ...s, roomTypeId: type!.id, stayDate: day(1), physical: 4, outOfOrder: 1, sold: 2 },
      ]);
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const book = async (no: string, status: 'confirmed' | 'checked_in', arrival: string, departure: string, nightly: bigint, roomNo: string | null) => {
        const [row] = await tx.insert(reservation).values({ ...s, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival, departure, adults: 2, status, source: 'phone', ...(status === 'checked_in' && { checkedInAt: new Date('2026-12-06T10:00:00Z') }) }).returning({ id: reservation.id });
        const nights = [];
        for (let d = arrival; d < departure; d = addDays(d, 1)) {
          nights.push({ ...s, reservationId: row!.id, stayDate: d, ratePlanId: plan!.id, amountMinor: nightly, quotedMinor: nightly, currency: 'NPR' });
        }
        await tx.insert(reservationNight).values(nights);
        const [window] = await tx.insert(folio).values({ ...s, reservationId: row!.id, payeeName: 'Asha Gurung' }).returning({ id: folio.id });
        if (roomNo) {
          await tx.insert(roomAssignment).values({ ...s, roomId: roomId(roomNo), kind: 'reservation', reservationId: row!.id, startDate: arrival, endDate: departure });
        }
        return { id: row!.id, folioId: window!.id };
      };
      const inHouse = await book('R-1', 'checked_in', day(-1), day(1), 5000_00n, '101');
      ids.noShow = (await book('R-2', 'confirmed', TODAY, day(2), 4000_00n, null)).id;
      const agency = await book('R-3', 'checked_in', TODAY, day(1), 3000_00n, '102');
      // R-3 came through a travel agency, billed to its account
      const [account] = await tx.insert(companyAccount).values({ ...s, name: 'Himalaya Treks', kind: 'agency', createdBy: 'seed' }).returning({ id: companyAccount.id });
      await tx.update(reservation).set({ companyAccountId: account!.id }).where(eq(reservation.id, agency.id));
      // Payments today: cash 2,000 (500 refunded) and Khalti 1,000
      const pay = async (kind: 'payment' | 'refund', method: 'cash' | 'khalti', amount: bigint) => {
        const [posting] = await tx.insert(folioPosting).values({ ...s, folioId: inHouse.folioId, businessDate: TODAY, kind, unitAmountMinor: amount, amountMinor: kind === 'payment' ? -amount : amount, currency: 'NPR', description: `${kind} · ${method}`, source: 'payment', sourceRef: crypto.randomUUID(), createdBy: 'seed' }).returning({ id: folioPosting.id });
        await tx.insert(payment).values({ ...s, folioId: inHouse.folioId, kind, method, amountMinor: amount, currency: 'NPR', postingId: posting!.id, businessDate: TODAY, createdBy: 'seed', ...(kind === 'refund' && { reason: 'Overpaid' }) });
      };
      await pay('payment', 'cash', 2000_00n);
      await pay('payment', 'khalti', 1000_00n);
      await pay('refund', 'cash', 500_00n);
      await tx.insert(nightAuditAck).values([
        { ...s, businessDate: TODAY, check: 'arrival', itemId: ids.noShow, acknowledgedBy: 'user_na' },
        // Closed without counting the drawer (Unit 15.3)
        { ...s, businessDate: TODAY, check: 'cash_count', itemId: s.propertyId, acknowledgedBy: 'user_na' },
      ]);
    });
    as('user_na');
    // Audit the day: no-show and fee, room charges and taxes, journal, statistics; step 6 queues exports
    await call(startAudit, {});
    await drain(['night_audit.step']);
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('reports tax by code, with a compound tax on what came before it', async () => {
    // VAT is charged on room plus service charge (8,000 + 800) and on the fee (8,000)
    expect(await report('tax')).toMatchObject({
      rows: [
        { code: 'SC', taxable: '800000', tax: '80000' },
        { code: 'VAT', taxable: '1680000', tax: '218400' },
      ],
      totals: { tax: '298400' },
    });
  });

  it('reports occupancy from the audit, payments by method, guests in house and movements', async () => {
    expect(await report('occupancy', day(-3), TODAY)).toMatchObject({
      rows: [{ date: TODAY, rooms_available: 3, rooms_sold: 2, occupancy: 6667, room_revenue: '800000', adr: '400000', revpar: '266667', arrivals: 1, departures: 0, no_shows: 1 }],
      totals: { rooms_available: 3, rooms_sold: 2, occupancy: 6667, adr: '400000', revpar: '266667' },
    });
    expect(await report('payments')).toMatchObject({
      rows: [
        { method: 'cash', payments: 1, received: '200000', refunds: 1, refunded: '50000', net: '150000' },
        { method: 'khalti', payments: 1, received: '100000', refunds: 0, refunded: '0', net: '100000' },
      ],
      totals: { payments: 2, received: '300000', refunded: '50000', net: '250000' },
    });
    // Each room with who booked it, the night's plan and price, days to check-out, and what its folios owed
    // at the end of the day: room, service charge and VAT, less what was paid (R-1: 6,215 - 2,500)
    expect(await report('in_house', day(-5), TODAY)).toMatchObject({
      from: TODAY,
      rows: [
        { room: '101', guest: 'Asha Gurung', booked_by: null, source: 'phone', plan: 'BAR · EP', rate: '500000', arrival: day(-1), departure: day(1), days_left: 1, balance: '371500', confirmation: 'R-1', guests: 2 },
        { room: '102', guest: 'Asha Gurung', booked_by: 'Himalaya Treks', source: 'phone', plan: 'BAR · EP', rate: '300000', arrival: TODAY, departure: day(1), days_left: 1, balance: '372900', confirmation: 'R-3', guests: 2 },
      ],
      totals: { rate: '800000', balance: '744400', guests: 4 },
    });
    expect((await report('movements', TODAY, day(1))).rows.map(r => [r.date, r.movement, r.confirmation, r.room, r.status])).toEqual([
      [TODAY, 'arrival', 'R-2', null, 'no_show'],
      [TODAY, 'arrival', 'R-3', '102', 'checked_in'],
      [day(1), 'departure', 'R-1', '101', 'checked_in'],
      [day(1), 'departure', 'R-3', '102', 'checked_in'],
    ]);

    const trial = await report('trial_balance');

    expect(trial.totals!.debit).toBe(trial.totals!.credit);
    expect(trial.rows.length).toBeGreaterThan(3);
  });

  it('exports a report to a file in the background, and links to it', async () => {
    const queued = await call(exportReport, { report: 'tax', from: TODAY, to: TODAY, format: 'csv', locale: 'en' });

    expect(queued).toMatchObject({ ok: true });

    await drain(['report.export']);

    const [made] = await db().select().from(reportExport).where(eq(reportExport.id, queued.data.exportId));

    expect(made).toMatchObject({ status: 'succeeded', rowCount: 2, requestedBy: 'user_na', fileKey: `org/${ORG}/property/${ids.pokhara}/report_export/${made!.id}.csv` });

    const file = h.stored.get(made!.fileKey!)!;

    expect(file.type).toBe('text/csv');
    expect(new TextDecoder().decode(file.body).split('\r\n')[0]).toBe('Code,Name,Taxable amount,Tax');
    expect(await call(downloadExport, { exportId: made!.id })).toMatchObject({ ok: true, data: { url: `https://files.test/${made!.fileKey}?as=pokhara_tax_${TODAY}.csv` } });
  });

  it('names columns and values in the language asked for', async () => {
    const { data } = await call(exportReport, { report: 'payments', from: TODAY, to: TODAY, format: 'csv', locale: 'ne' });
    await drain(['report.export']);
    const [made] = await db().select().from(reportExport).where(eq(reportExport.id, data.exportId));

    expect(new TextDecoder().decode(h.stored.get(made!.fileKey!)!.body).split('\r\n').slice(0, 2)).toEqual([
      'माध्यम,भुक्तानी,प्राप्त,फिर्ता,फिर्ता रकम,खुद',
      'नगद,1,2000.00,1,500.00,1500.00',
    ]);
  });

  it('has night audit make one workbook of the closed day: figures, rooms in house, revenue, payments and tax', async () => {
    const audit = await db().select().from(reportExport);

    expect(audit.map(e => [e.report, e.fromDate, e.toDate, e.format, e.requestedBy, e.nightAuditRunId !== null])).toEqual([['night_audit', TODAY, TODAY, 'xlsx', 'user_na', true]]);

    await drain(['report.export']);
    const [made] = await db().select().from(reportExport);

    expect(made).toMatchObject({ status: 'succeeded', rowCount: 2 });

    const files = unzip(h.stored.get(made!.fileKey!)!.body);

    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Night audit" sheetId="1" r:id="rId1"/><sheet name="Payments by method" sheetId="2" r:id="rId2"/><sheet name="Tax summary" sheetId="3" r:id="rId3"/>');
    expect(sheetCells(files.get('xl/worksheets/sheet1.xml')!)).toEqual([
      ['Pokhara'],
      ['Night audit report', TODAY],
      [],
      ['Summary'],
      ['Rooms available', '3'],
      ['Rooms sold', '2'],
      ['Occupancy', '0.6667'],
      ['ADR', '4000.00'],
      ['RevPAR', '2666.67'],
      ['Room revenue', '8000.00'],
      ['Arrivals', '1'],
      ['Departures', '0'],
      ['No-shows', '1'],
      ['Guests in house', '4'],
      ['Payments received (net)', '2500.00'],
      ['Owed by guests in house', '7444.00'],
      [],
      ['In house that night'],
      ['Room', 'Guest', 'Booked by', 'Source', 'Plan', 'Rate', 'Arrival', 'Departure', 'Days to check-out', 'Balance due', 'Confirmation', 'Guests'],
      ['101', 'Asha Gurung', 'Phone', 'BAR · EP', '5000.00', day(-1), day(1), '1', '3715.00', 'R-1', '2'],
      ['102', 'Asha Gurung', 'Himalaya Treks', 'Phone', 'BAR · EP', '3000.00', TODAY, day(1), '1', '3729.00', 'R-3', '2'],
      ['Total', '8000.00', '7444.00', '4'],
      [],
      ['Revenue by charge code'],
      ['Code', 'Name', 'Net', 'Tax', 'Total'],
      ['CXL', 'Cancellation fee', '8000.00', '1040.00', '9040.00'],
      ['ROOM', 'Room', '8000.00', '1944.00', '9944.00'],
      ['Total', '16000.00', '2984.00', '18984.00'],
      [],
      // Money out (Unit 15.3): nothing spent that day, the drawer not counted, profit = revenue before tax
      ['Money out'],
      ['Expenses', '0.00'],
      ['Purchase bills recorded', '0.00'],
      ['Paid to vendors', '0.00'],
      [],
      ['Expenses by category'],
      ['No expenses on this day.'],
      [],
      ['Vendor payments by method'],
      ['No vendor was paid on this day.'],
      [],
      ['Cash drawer'],
      ['The drawer wasn’t counted on this day.'],
      [],
      ['Food cost'],
      ['Food and drink revenue before tax', '0.00'],
      ['Issued to the kitchen, at cost', '0.00'],
      ['What the kitchen used may have been issued on another day: the food cost report over a period is steadier.'],
      [],
      ['Estimated profit'],
      ['Revenue before tax', '16000.00'],
      ['Expenses before VAT', '0.00'],
      ['Bills before VAT', '0.00'],
      ['Estimated profit', '16000.00'],
      ['An estimate: bills count on the day they are recorded, not the day what they bought is used.'],
      [],
    ]);
    expect(sheetCells(files.get('xl/worksheets/sheet2.xml')!)[1]).toEqual(['Cash', '1', '2000.00', '1', '500.00', '1500.00']);
    expect(sheetCells(files.get('xl/worksheets/sheet3.xml')!).map(row => row[0])).toEqual(['Code', 'SC', 'VAT', 'Total']);
    expect(await call(downloadExport, { exportId: made!.id })).toMatchObject({ ok: true, data: { url: `https://files.test/${made!.fileKey}?as=pokhara_night_audit_${TODAY}.xlsx` } });
  });

  it('makes a closed day\'s night audit report again on request, never an open day\'s', async () => {
    const again = await call(exportNightAudit, { date: TODAY, locale: 'ne' });

    expect(again).toMatchObject({ ok: true });

    await drain(['report.export']);
    const [made] = await db().select().from(reportExport).where(eq(reportExport.id, again.data.exportId));

    expect(made).toMatchObject({ report: 'night_audit', status: 'succeeded', requestedBy: 'user_na', nightAuditRunId: null });
    expect(files(made!.fileKey!)).toContain('<sheet name="रात्रि लेखापरीक्षण" sheetId="1" r:id="rId1"/>');
    expect(await call(exportNightAudit, { date: day(1), locale: 'en' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { date: ['not_closed'] } } });

    as('user_hk');

    expect(await call(exportNightAudit, { date: TODAY, locale: 'en' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('fails an export of the retired daily revenue report instead of crashing the job', async () => {
    const [old] = await systemTransaction(db(), tx => tx.insert(reportExport).values({ orgId: ORG, propertyId: ids.pokhara!, report: 'revenue', fromDate: TODAY, toDate: TODAY, format: 'csv', requestedBy: 'user_na' }).returning({ id: reportExport.id }));
    await runJob(db(), { id: crypto.randomUUID(), topic: 'report.export', orgId: ORG, payload: { propertyId: ids.pokhara, exportId: old!.id }, maxAttempts: 1 }, renderReportExport as JobHandler);

    expect((await db().select().from(reportExport).where(eq(reportExport.id, old!.id)))[0]).toMatchObject({ status: 'failed', error: 'report_retired' });
  });

  it('refuses exports without storage, downloads of unfinished files, and staff without reports', async () => {
    h.storage = false;

    expect(await call(exportReport, { report: 'tax', from: TODAY, to: TODAY, format: 'xlsx', locale: 'en' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { format: ['storage'] } } });

    h.storage = true;
    const { data } = await call(exportReport, { report: 'tax', from: TODAY, to: TODAY, format: 'xlsx', locale: 'en' });

    expect(await call(downloadExport, { exportId: data.exportId })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { exportId: ['pending'] } } });
    expect(await call(exportReport, { report: 'tax', from: TODAY, to: day(-1), format: 'xlsx', locale: 'en' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    as('user_hk');

    expect(await call(exportReport, { report: 'tax', from: TODAY, to: TODAY, format: 'xlsx', locale: 'en' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
