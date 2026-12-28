import type { TestDb } from '@tests/support/db';
import type { CbmsClient } from '@/features/invoicing/cbms/client';
import type { CbmsRequest } from '@/features/invoicing/cbms/payload';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { postCharge } from '@/features/folio/actions';
import { issueCreditNote, issueInvoice, printInvoice, retryCbms, saveCbmsLogin } from '@/features/invoicing/actions';
import { CbmsUnreachable } from '@/features/invoicing/cbms/client';
import { CBMS_MAX_ATTEMPTS } from '@/features/invoicing/cbms/payload';
import { runCbmsSync } from '@/features/invoicing/service/cbms';
import { exportReport } from '@/features/reports/actions';
import { runReport } from '@/features/reports/service/reports';
import { createReservation } from '@/features/reservations/actions';
import { loadKeyring } from '@/libs/KeyringEnv';
import { auditLog, cbmsSync, chargeCode, folio, guest, invoice, organization, orgMember, outbox, property, propertyMember, propertySecret, ratePlan, ratePrice, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays, dateInTimeZone } from '@/utils/BusinessDate';

// IRD CBMS real-time sync (Unit 11.1, ADR-034): a sync row and a job for every Nepal invoice and credit
// note, posted with the property's encrypted login; retries, failures that wait for staff, "send again",
// credit notes after their invoice, other markets never syncing, and IRD's certification reports.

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
vi.mock('@/server/storage', async importOriginal => ({ ...await importOriginal<typeof import('@/server/storage')>(), storageConfigured: async () => true }));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const NOW = new Date('2026-12-07T06:00:00Z');
type Result = { ok: boolean; data?: any; error?: any };

/** A CBMS that records each request and answers from a script (default `200`). */
function scripted(...answers: Array<string | Error>) {
  const requests: CbmsRequest[] = [];
  const client: CbmsClient = {
    name: 'fake',
    async post(request) {
      requests.push(request);
      const answer = answers.shift() ?? '200';
      if (answer instanceof Error) {
        throw answer;
      }
      return { status: 200, body: answer };
    },
  };
  return { client, requests };
}

describe('IRD CBMS sync (Unit 11.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '' };
  const codes: Record<string, string> = {};
  const scope = () => ({ orgId: ORG, propertyId: ids.pokhara });
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });

  /** A booked stay with one room charge (5,000 + 10 % service + 13 % VAT), invoiced. */
  const invoiced = async (buyer: object = {}) => {
    const booked = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: TODAY, departure: addDays(TODAY, 1), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(booked.ok).toBe(true);

    const [win] = await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, booked.data.id));
    const charged = await call(postCharge, { folioId: win!.id, chargeCodeId: codes.ROOM, quantity: 1, unitPrice: '5000.00', taxInclusive: false, description: null });

    expect(charged.ok).toBe(true);

    const issued = await call(issueInvoice, { folioId: win!.id, buyerName: '', buyerPan: '', ...buyer });

    expect(issued.ok).toBe(true);

    return issued.data as { id: string; number: string };
  };
  const syncOf = async (invoiceId: string) => (await db().select().from(cbmsSync).where(eq(cbmsSync.invoiceId, invoiceId)))[0];
  const jobs = async (invoiceId: string) =>
    (await db().select({ topic: outbox.topic, payload: outbox.payload, dedupeKey: outbox.dedupeKey, availableAt: outbox.availableAt }).from(outbox))
      .filter(row => row.topic !== 'invoice.render_pdf' && (row.payload as { invoiceId?: string }).invoiceId === invoiceId);
  const run = (invoiceId: string, seq: number, client: CbmsClient, now = NOW) =>
    tenantTransaction(db(), scope(), tx => runCbmsSync(tx, scope(), { invoiceId, seq }, { client, keyring: loadKeyring(), now }));
  const login = (username = 'hotel_pokhara') => call(saveCbmsLogin, { username, password: 's3cret!' });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId === 'user_gm' ? 'Sita Rai' : 'Hari', clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, scope());
      for (const c of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode)) {
        codes[c.code] = c.id;
      }
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), physical: 5 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'NP' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_gm');
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('gives a Nepal invoice a sync row and a job in the issuing transaction, then posts it once', async () => {
    const doc = await invoiced({ buyerName: 'Everest Treks', buyerPan: '600000001' });

    expect(await syncOf(doc.id)).toMatchObject({ status: 'pending', seq: 1, attempts: 0, realtime: true });
    expect(await jobs(doc.id)).toEqual([expect.objectContaining({ topic: 'invoice.issued', dedupeKey: `cbms:${doc.id}:1:0` })]);

    expect((await login()).ok).toBe(true);

    // Saving the login re-sends what isn't in CBMS: the issued chain is retired by a new one
    const resent = await syncOf(doc.id);

    expect(resent).toMatchObject({ status: 'pending', seq: 2, realtime: false });

    const cbms = scripted('200');

    expect(await run(doc.id, 1, cbms.client)).toMatchObject({ status: 'stale' });
    expect(await run(doc.id, 2, cbms.client)).toMatchObject({ status: 'synced', code: '200' });
    expect(cbms.requests).toHaveLength(1);
    expect(cbms.requests[0]!.path).toBe('/api/bill');

    const body = JSON.parse(cbms.requests[0]!.body);

    expect(body).toMatchObject({
      username: 'hotel_pokhara',
      password: 's3cret!',
      seller_pan: '601234567',
      buyer_pan: '600000001',
      buyer_name: 'Everest Treks',
      fiscal_year: '2083.084',
      invoice_number: doc.number,
      invoice_date: '2083.08.21',
      // 5,000 + 500 service charge = 5,500 taxable; 13 % VAT = 715
      total_sales: 6215,
      taxable_sales_vat: 5500,
      vat: 715,
      tax_exempted_sales: 0,
      isrealtime: false,
    });
    expect(await syncOf(doc.id)).toMatchObject({ status: 'synced', lastCode: '200', attempts: 1, syncedAt: NOW });
    // A synced document is never posted again
    expect(await run(doc.id, 2, cbms.client)).toMatchObject({ status: 'stale' });

    const [entry] = await db().select().from(auditLog).where(and(eq(auditLog.action, 'invoice.cbms_synced'), eq(auditLog.entityId, doc.id)));

    expect(entry).toMatchObject({ actorType: 'system', after: expect.objectContaining({ number: doc.number, code: '200', realtime: false }) });
  });

  it('fails a document without a login, and sends it again once the login is saved', async () => {
    const doc = await invoiced();

    expect(await run(doc.id, 1, scripted().client)).toMatchObject({ status: 'failed', reason: 'not_configured' });
    expect(await syncOf(doc.id)).toMatchObject({ status: 'failed', reason: 'not_configured', attempts: 1 });

    const saved = await login();

    expect(saved.data).toEqual({ resent: 1 });
    expect(await jobs(doc.id)).toContainEqual(expect.objectContaining({ topic: 'cbms.sync', payload: { propertyId: ids.pokhara, invoiceId: doc.id, seq: 2 } }));
    expect(await run(doc.id, 2, scripted('200').client)).toMatchObject({ status: 'synced' });

    // The login is stored encrypted, never in the clear or in the audit log
    const [secret] = await db().select().from(propertySecret).where(eq(propertySecret.name, 'cbms.credentials'));

    expect(secret!.ciphertext).not.toContain('s3cret');

    const audits = await db().select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'cbms.login.save'));

    expect(JSON.stringify(audits)).not.toContain('s3cret');
  });

  it('retries with growing delays when IRD can\'t be reached, then waits for staff', async () => {
    const doc = await invoiced();
    await login();
    const seq = (await syncOf(doc.id))!.seq;
    const down = scripted(...Array.from({ length: CBMS_MAX_ATTEMPTS }, () => new CbmsUnreachable('ECONNREFUSED')));

    expect(await run(doc.id, seq, down.client)).toMatchObject({ status: 'retrying', reason: 'unreachable' });

    const [retry] = (await jobs(doc.id)).filter(job => job.dedupeKey === `cbms:${doc.id}:${seq}:1`);

    expect(retry!.topic).toBe('cbms.sync');

    for (let attempt = 2; attempt < CBMS_MAX_ATTEMPTS; attempt++) {
      expect(await run(doc.id, seq, down.client)).toMatchObject({ status: 'retrying' });
    }

    expect(await run(doc.id, seq, down.client)).toMatchObject({ status: 'failed', reason: 'unreachable' });
    expect(await syncOf(doc.id)).toMatchObject({ status: 'failed', reason: 'unreachable', attempts: CBMS_MAX_ATTEMPTS, lastError: 'ECONNREFUSED' });

    // "Send again" starts a fresh chain, not real-time
    as('user_fd');
    const again = await call(retryCbms, { invoiceId: doc.id });

    expect(again.data).toEqual({ resent: 1 });
    expect(await syncOf(doc.id)).toMatchObject({ status: 'pending', seq: seq + 1, attempts: 0, reason: null, realtime: false });
    expect(await run(doc.id, seq + 1, scripted('101').client)).toMatchObject({ status: 'synced', code: '101' });

    const refused = await call(retryCbms, { invoiceId: doc.id });

    expect(refused.ok).toBe(false);
    expect(refused.error.fieldErrors).toEqual({ invoiceId: ['synced'] });
  });

  it('reads IRD\'s refusals: a wrong login and invalid fields wait for staff, a server error is retried', async () => {
    await login();
    const a = await invoiced();
    const b = await invoiced();
    const c = await invoiced();
    const seq = (id: string) => syncOf(id).then(row => row!.seq);

    expect(await run(a.id, await seq(a.id), scripted('100').client)).toMatchObject({ status: 'failed', reason: 'credentials' });
    expect(await run(b.id, await seq(b.id), scripted('{"message":"104"}').client)).toMatchObject({ status: 'failed', reason: 'invalid', code: '104' });
    expect(await run(c.id, await seq(c.id), scripted('103').client)).toMatchObject({ status: 'retrying', reason: 'rejected' });
    expect(await syncOf(b.id)).toMatchObject({ lastCode: '104', lastError: '{"message":"104"}' });
  });

  it('posts a credit note as a sales return, after its invoice', async () => {
    await login();
    const doc = await invoiced({ buyerName: 'Everest Treks', buyerPan: '600000001' });
    const note = await call(issueCreditNote, { invoiceId: doc.id, reason: 'Billed the wrong company' });

    expect(note.ok).toBe(true);
    expect(await jobs(note.data.id)).toEqual([expect.objectContaining({ topic: 'credit_note.issued' })]);

    // Its invoice isn't in CBMS yet: the return waits
    expect(await run(note.data.id, 1, scripted().client)).toMatchObject({ status: 'retrying', reason: 'waiting_for_invoice' });
    expect(await run(doc.id, (await syncOf(doc.id))!.seq, scripted('200').client)).toMatchObject({ status: 'synced' });

    const cbms = scripted('200');

    expect(await run(note.data.id, 1, cbms.client)).toMatchObject({ status: 'synced' });
    expect(cbms.requests[0]!.path).toBe('/api/billreturn');
    expect(JSON.parse(cbms.requests[0]!.body)).toMatchObject({
      ref_invoice_number: doc.number,
      credit_note_number: note.data.number,
      credit_note_date: '2083.08.21',
      reason_for_return: 'Billed the wrong company',
      total_sales: 6215,
      vat: 715,
      isrealtime: true,
    });
  });

  it('never syncs a property outside Nepal', async () => {
    await db().update(property).set({ country: 'IN' }).where(eq(property.id, ids.pokhara));
    const india = await invoiced();

    expect(await syncOf(india.id)).toBeUndefined();
    expect(await jobs(india.id)).toEqual([]);

    await db().update(property).set({ country: 'US' }).where(eq(property.id, ids.pokhara));
    const other = await invoiced();

    expect(await syncOf(other.id)).toBeUndefined();

    const saved = await login();

    expect(saved.ok).toBe(false);
    expect(saved.error.fieldErrors).toEqual({ username: ['not_nepal'] });

    // IRD's reports aren't offered there either
    const exported = await call(exportReport, { report: 'sales_register', from: TODAY, to: TODAY, format: 'csv', locale: 'en' });

    expect(exported.ok).toBe(false);
    expect(exported.error.fieldErrors).toEqual({ report: ['market'] });
  });

  it('exports IRD\'s certification pack: the sales register, the materialized view and the audit trail', async () => {
    await login();
    const doc = await invoiced({ buyerName: 'Everest Treks', buyerPan: '600000001' });
    await call(printInvoice, { invoiceId: doc.id, pdf: false });
    await run(doc.id, (await syncOf(doc.id))!.seq, scripted('200').client);
    const note = await call(issueCreditNote, { invoiceId: doc.id, reason: 'Billed the wrong company' });
    const report = (name: 'sales_register' | 'materialized_view' | 'audit_trail' | 'cbms_unsynced', on = TODAY) =>
      tenantTransaction(db(), scope(), tx => runReport(tx, scope(), { report: name, from: on, to: on }));

    const register = await report('sales_register');

    expect(register.rows).toEqual([
      expect.objectContaining({ number: doc.number, document: 'invoice', date_bs: '2083.08.21', buyer_pan: '600000001', total_sales: '621500', taxable: '550000', vat: '71500', exempt_sales: '0' }),
      expect.objectContaining({ number: note.data.number, document: 'credit_note', total_sales: '-621500', vat: '-71500' }),
    ]);
    expect(register.totals).toMatchObject({ total_sales: '0', vat: '0' });

    const view = await report('materialized_view');

    expect(view.rows[0]).toMatchObject({ bill_no: doc.number, fiscal_year: '2083/84', customer_pan: '600000001', sync_with_ird: 'yes', is_bill_printed: 'yes', is_bill_active: 'no', entered_by: 'Sita Rai', printed_by: 'Sita Rai', is_realtime: 'yes', total_amount: '621500' });
    expect(view.rows[1]).toMatchObject({ bill_no: note.data.number, sync_with_ird: 'no', is_bill_active: 'yes' });

    const unsynced = await report('cbms_unsynced');

    expect(unsynced.rows).toEqual([expect.objectContaining({ number: note.data.number, status: 'pending', reason: 'queued' })]);

    // The audit trail goes by the clock, not the business date
    const trail = await report('audit_trail', dateInTimeZone(new Date(), 'Asia/Kathmandu'));

    expect(trail.rows.map(row => row.action)).toEqual(expect.arrayContaining(['invoice.issue', 'invoice.print', 'invoice.cbms_synced', 'invoice.credit_note', 'cbms.login.save']));
    expect(trail.rows.find(row => row.action === 'invoice.cbms_synced')).toMatchObject({ actor: 'system' });
    expect(trail.rows.find(row => row.action === 'invoice.issue')).toMatchObject({ user: 'Sita Rai', outcome: 'succeeded' });
  });

  it('keeps sync rows to their tenant, and never deletes them', async () => {
    const doc = await invoiced();
    const other = await tenantTransaction(db(), { orgId: 'org_other' }, tx => tx.select().from(cbmsSync));

    expect(other).toEqual([]);
    await expect(tenantTransaction(db(), scope(), tx => tx.delete(cbmsSync).where(eq(cbmsSync.invoiceId, doc.id)))).rejects.toThrow();
    await expect(tenantTransaction(db(), scope(), tx => tx.update(cbmsSync).set({ status: 'synced' }).where(eq(cbmsSync.invoiceId, doc.id)))).rejects.toThrow();
    expect((await db().select().from(invoice)).length).toBe(1);
  });
});
