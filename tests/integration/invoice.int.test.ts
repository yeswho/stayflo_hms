import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { addWindow, postCharge, recordPayment, reversePosting, transferPostings } from '@/features/folio/actions';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { renderInvoicePdf } from '@/features/invoicing';
import { issueCreditNote, issueInvoice, printInvoice } from '@/features/invoicing/actions';
import { issueInvoice as issueInvoiceService } from '@/features/invoicing/service/invoices';
import { createReservation } from '@/features/reservations/actions';
import { chargeCode, folio, folioPosting, guest, invoice, invoicePosting, invoiceSequence, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, room, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { fiscalYearOf } from '@/utils/fiscal-year';

// Invoices end to end (Unit 4.8, FR-13.1–13.3, ADR-013): gap-free numbers per fiscal year and series,
// snapshot totals, credit notes that reverse what they cancel, the ledger refusing to touch invoiced
// charges, the immutability trigger, print counting, check-out invoicing and the PDF job.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  stored: [] as Array<{ key: string; bytes: number }>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
vi.mock('@/features/invoicing/pdf', () => ({ htmlToPdf: async (html: string) => new TextEncoder().encode(`%PDF ${html.length}`) }));
// A configured env bucket, so new references are bare keys on it (the transfers themselves are faked below)
vi.mock('@/libs/StorageEnv', async importOriginal => ({
  ...await importOriginal<typeof import('@/libs/StorageEnv')>(),
  loadStorageConfig: () => ({ endpoint: 'https://bucket.test', region: 'auto', bucket: 'stayflo', accessKeyId: 'test', secretAccessKey: 'test' }),
}));
vi.mock('@/server/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/server/storage')>();
  return {
    ...actual,
    putObject: async (_scope: unknown, _kind: unknown, key: string, body: Uint8Array) => {
      h.stored.push({ key, bytes: body.byteLength });
    },
    presignDownload: async (_scope: unknown, _kind: unknown, key: string) => `https://bucket.test/${key}?signed`,
  };
});

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const FY = fiscalYearOf('nepal', TODAY);
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('invoices (Unit 4.8)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '', room101: '' };
  const codes: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const book = async () => {
    const result = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(0), departure: day(1), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const windowOf = async (id: string, no = 1) => (await db().select({ id: folio.id }).from(folio).where(and(eq(folio.reservationId, id), eq(folio.windowNo, no))))[0]!.id;
  const charge = (folioId: string, code: string, unitPrice: string) =>
    call(postCharge, { folioId, chargeCodeId: codes[code], quantity: 1, unitPrice, taxInclusive: false, description: null });
  const issue = (folioId: string, extra: object = {}) => call(issueInvoice, { folioId, buyerName: '', buyerPan: '', ...extra });
  const rootOf = async (folioId: string, code: string) =>
    (await db().select({ id: folioPosting.id }).from(folioPosting).where(and(eq(folioPosting.folioId, folioId), eq(folioPosting.chargeCodeId, codes[code]!), eq(folioPosting.kind, 'charge'))))[0]!.id;
  const balanceOf = async (folioId: string) =>
    (await db().select({ sum: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` }).from(folioPosting).where(eq(folioPosting.folioId, folioId)))[0]!.sum;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.stored = [];
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_acc', 'user_hka'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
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
      await tx.insert(roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 3 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'GB' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('invoices what a window hasn\'t been invoiced for, numbered without gaps', async () => {
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '10000');
    await call(recordPayment, { folioId: w1, method: 'cash', amount: '2430', currency: 'NPR', fxRate: null, reference: null, cardLast4: null });

    const first = await issue(w1, { buyerPan: '609876543' });

    expect(first).toMatchObject({ ok: true, data: { number: `${FY.label}-000001`, totalMinor: '1243000' } });

    const [row] = await db().select().from(invoice).where(eq(invoice.id, first.data.id));

    // Room 10,000, SC 10%, VAT 13% on both (FR-13.1)
    expect(row).toMatchObject({ series: 'invoice', fiscalYear: FY.label, number: 1, buyerName: expect.stringContaining('Asha'), buyerPan: '609876543', issuedBusinessDate: TODAY, printCount: 0, pdfKey: null });
    expect(row!.seller).toEqual({ name: 'Hotel Pokhara', pan: '601234567', address: 'Lakeside, Pokhara', taxIdKind: 'pan' });
    expect(row!.lines).toEqual([{ date: TODAY, description: 'Room', code: 'ROOM', quantity: 1, unitAmountMinor: '1000000', amountMinor: '1000000' }]);
    expect(row!.totals).toEqual({
      netMinor: '1000000',
      taxes: [{ code: 'SC', name: 'Service charge', amountMinor: '100000', output: false }, { code: 'VAT', name: 'VAT', amountMinor: '143000', output: true }],
      taxableMinor: '1100000',
      totalMinor: '1243000',
      paidMinor: '243000',
      balanceMinor: '1000000',
    });

    // Nothing new: nothing to invoice
    expect(await issue(w1)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { folioId: ['nothing_to_invoice'] } } });

    // A charge and its reversal cancel out and aren't printed; a new charge is the next invoice
    await charge(w1, 'BEV', '300');
    as('user_fom');

    expect((await call(reversePosting, { postingId: await rootOf(w1, 'BEV'), reason: 'Rung up twice' })).ok).toBe(true);

    expect(await issue(w1)).toMatchObject({ ok: false, error: { fieldErrors: { folioId: ['nothing_to_invoice'] } } });

    await charge(w1, 'FOOD', '500');

    expect(await issue(w1, { buyerName: 'Everest Treks Pvt Ltd' })).toMatchObject({ ok: true, data: { number: `${FY.label}-000002`, totalMinor: '62150' } });
    expect(await db().select({ nextNo: invoiceSequence.nextNo }).from(invoiceSequence)).toEqual([{ nextNo: 3 }]);

    // A housekeeper can't issue invoices; a bad PAN is refused before anything happens
    as('user_hka');

    expect(await issue(w1)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fd');

    expect(await issue(w1, { buyerPan: '12345' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('keeps invoiced charges as billed until a credit note reverses them', async () => {
    const id = await book();
    const w1 = await windowOf(id);
    await charge(w1, 'ROOM', '10000');
    await charge(w1, 'LAUNDRY', '200');
    const room = await rootOf(w1, 'ROOM');
    const billed = await issue(w1);

    expect(billed.ok).toBe(true);

    as('user_fom');

    expect((await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Everest Treks', payeePan: null })).ok).toBe(true);
    expect(await call(reversePosting, { postingId: room, reason: 'Upgrade was free' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { postingId: ['invoiced'] } } });
    expect(await call(transferPostings, { postingIds: [room], to: { folioId: await windowOf(id, 2) } })).toMatchObject({ ok: false, error: { fieldErrors: { postingIds: ['invoiced'] } } });

    // Only the GM and accounts issue credit notes (PRD §3)
    expect(await call(issueCreditNote, { invoiceId: billed.data.id, reason: 'Wrong guest' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_acc');
    const before = await balanceOf(w1);
    const note = await call(issueCreditNote, { invoiceId: billed.data.id, reason: 'Billed to the wrong guest' });

    expect(note).toMatchObject({ ok: true, data: { number: `CN-${FY.label}-000001` } });
    // Every billed charge reversed with its taxes: the window owes nothing for them
    expect(BigInt(before)).toBe(12_430_00n + 248_60n);
    expect(await balanceOf(w1)).toBe('0');

    const [cn] = await db().select().from(invoice).where(eq(invoice.id, note.data.id));

    expect(cn).toMatchObject({ series: 'credit_note', number: 1, refInvoiceId: billed.data.id, reason: 'Billed to the wrong guest' });
    expect(cn!.totals).toMatchObject({ netMinor: '-1020000', totalMinor: '-1267860', taxableMinor: '-1122000', balanceMinor: '0' });
    expect(cn!.lines.map(l => l.amountMinor)).toEqual(['-1000000', '-20000']);
    // The reversals belong to the credit note, so they aren't invoiced again
    expect((await db().select().from(invoicePosting).where(eq(invoicePosting.invoiceId, note.data.id))).length).toBe(6);
    expect(await issue(w1)).toMatchObject({ ok: false, error: { fieldErrors: { folioId: ['nothing_to_invoice'] } } });

    // One credit note per invoice; a credit note isn't credited
    expect(await call(issueCreditNote, { invoiceId: billed.data.id, reason: 'Again' })).toMatchObject({ ok: false, error: { fieldErrors: { invoiceId: ['credited'] } } });
    expect(await call(issueCreditNote, { invoiceId: note.data.id, reason: 'Undo' })).toMatchObject({ ok: false, error: { fieldErrors: { invoiceId: ['credit_note'] } } });

    // Re-billed correctly: a new invoice, the next number of its series
    as('user_fom');
    await charge(w1, 'ROOM', '8000');

    expect(await issue(w1, { buyerName: 'Ram Thapa' })).toMatchObject({ ok: true, data: { number: `${FY.label}-000002` } });
  });

  it('refuses any change to an issued invoice but its print fields, for every role', async () => {
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '10000');
    const billed = await issue(w1);
    const code = async (fn: (tx: DbExecutor) => Promise<unknown>) => {
      try {
        await systemTransaction(db(), fn);
        return 'ok';
      } catch (error) {
        return (error as { cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
      }
    };
    const own = eq(invoice.id, billed.data.id);

    expect(await code(tx => tx.update(invoice).set({ buyerName: 'Someone else' }).where(own))).toBe('SF001');
    expect(await code(tx => tx.update(invoice).set({ totals: { netMinor: '0', taxes: [], taxableMinor: '0', totalMinor: '0', paidMinor: '0', balanceMinor: '0' } }).where(own))).toBe('SF001');
    expect(await code(tx => tx.delete(invoice).where(own))).toBe('SF001');
    expect(await code(tx => tx.delete(invoicePosting))).toBe('SF001');
    expect(await code(tx => tx.update(invoice).set({ pdfKey: 'a' }).where(own))).toBe('ok');
    expect(await code(tx => tx.update(invoice).set({ pdfKey: 'b' }).where(own))).toBe('SF001');
    expect(await code(tx => tx.update(invoice).set({ printCount: 3 }).where(own))).toBe('ok');
    expect(await code(tx => tx.update(invoice).set({ printCount: 2 }).where(own))).toBe('SF001');
  });

  it('consumes no number in a rolled-back issue', async () => {
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '10000');
    as('user_fd');
    const ctx = await requireTenant('pokhara');

    await expect(tenantTransaction(db(), ctx, async (tx) => {
      await issueInvoiceService(ctx, tx, { folioId: w1, buyerName: null, buyerPan: null }, async () => {});
      throw new Error('Printer on fire');
    })).rejects.toThrow('Printer on fire');

    expect(await db().select().from(invoice)).toEqual([]);
    expect(await issue(w1)).toMatchObject({ ok: true, data: { number: `${FY.label}-000001` } });
  });

  it('starts a new series in a new fiscal year', async () => {
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '10000');

    expect((await issue(w1)).data.number).toBe(`${FY.label}-000001`);

    const next = addDays(FY.end, 1);
    await systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: next }).where(eq(property.id, ids.pokhara)));
    await charge(w1, 'FOOD', '500');
    const nextYear = fiscalYearOf('nepal', next).label;

    expect(nextYear).not.toBe(FY.label);
    expect((await issue(w1)).data.number).toBe(`${nextYear}-000001`);
    expect((await db().select({ fy: invoiceSequence.fiscalYear, next: invoiceSequence.nextNo }).from(invoiceSequence)).sort((a, b) => a.fy.localeCompare(b.fy))).toEqual([{ fy: FY.label, next: 2 }, { fy: nextYear, next: 2 }]);
  });

  it('invoices each window with charges at check-out', async () => {
    const id = await book();
    const stay = async () => (await db().select({ version: reservation.version }).from(reservation).where(eq(reservation.id, id)))[0]!;

    expect((await call(checkIn, { reservationId: id, version: (await stay()).version, roomId: ids.room101, purposeOfVisit: 'Trekking', arrivedFrom: 'Kathmandu', nextDestination: 'Jomsom', cardSigned: true, idScanKeys: [], roomNotReady: null })).ok).toBe(true);

    const w1 = await windowOf(id);
    await charge(w1, 'ROOM', '10000');

    expect((await call(addWindow, { reservationId: id, payeeType: 'company', payeeName: 'Everest Treks', payeePan: '600000001' })).ok).toBe(true);

    await call(addWindow, { reservationId: id, payeeType: 'guest', payeeName: 'Nobody', payeePan: null });
    const w2 = await windowOf(id, 2);
    await charge(w2, 'FOOD', '1000');
    // An earlier invoice of window 1 isn't repeated
    await issue(w1);
    await charge(w1, 'MINIBAR', '100');
    for (const [w, amount] of [[w1, '12554.30'], [w2, '1243']] as const) {
      expect((await call(recordPayment, { folioId: w, method: 'cash', amount, currency: 'NPR', fxRate: null, reference: null, cardLast4: null })).ok).toBe(true);
    }

    const out = await call(checkOut, { reservationId: id, version: (await stay()).version, settleWithBalance: false });

    expect(out).toMatchObject({ ok: true, data: { invoices: [`${FY.label}-000002`, `${FY.label}-000003`] } });

    const issued = await db().select({ number: invoice.number, folioId: invoice.folioId, buyerName: invoice.buyerName, buyerPan: invoice.buyerPan, total: sql<string>`${invoice.totals}->>'totalMinor'` }).from(invoice).orderBy(invoice.number);

    expect(issued.slice(1)).toEqual([
      { number: 2, folioId: w1, buyerName: expect.stringContaining('Asha'), buyerPan: null, total: '12430' },
      { number: 3, folioId: w2, buyerName: 'Everest Treks', buyerPan: '600000001', total: '124300' },
    ]);
  });

  it('counts prints, renders the PDF once, and links to it', async () => {
    const w1 = await windowOf(await book());
    await charge(w1, 'ROOM', '10000');
    const billed = await issue(w1);
    const print = (pdf = false) => call(printInvoice, { invoiceId: billed.data.id, pdf });

    // The PDF isn't ready until the worker has run
    expect(await print(true)).toMatchObject({ ok: false, error: { fieldErrors: { invoiceId: ['pdf_pending'] } } });
    expect(await print()).toMatchObject({ ok: true, data: { printNo: 1, url: null } });
    expect(await print()).toMatchObject({ ok: true, data: { printNo: 2 } });

    const job = (attempt: number) => tenantTransaction(db(), { orgId: ORG }, tx => renderInvoicePdf({ tx, orgId: ORG, payload: { propertyId: ids.pokhara, invoiceId: billed.data.id }, jobId: `j${attempt}`, attempt }));
    const key = `org/${ORG}/property/${ids.pokhara}/invoice_pdf/${billed.data.id}.pdf`;

    expect(await job(1)).toMatchObject({ status: 'stored', key });
    expect(await job(2)).toEqual({ status: 'exists', key });
    expect(h.stored).toHaveLength(1);
    // The refused PDF print above rolled back: this is the third
    expect(await print(true)).toMatchObject({ ok: true, data: { printNo: 3, url: `https://bucket.test/${key}?signed` } });

    // The issue queued the job through the outbox
    const queued = await systemTransaction(db(), tx => tx.select({ topic: outbox.topic, payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'invoice.render_pdf')));

    expect(queued).toEqual([{ topic: 'invoice.render_pdf', payload: { propertyId: ids.pokhara, invoiceId: billed.data.id } }]);
  });
});
