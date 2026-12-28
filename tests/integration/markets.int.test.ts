import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { addWindow, postCharge } from '@/features/folio/actions';
import { issueInvoice } from '@/features/invoicing/actions';
import { createReservation } from '@/features/reservations/actions';
import { updatePropertySettings } from '@/features/tenancy/actions';
import { account, chargeCode, folio, folioPosting, guest, invoice, organization, orgMember, property, propertyMember, ratePlan, ratePrice, roomType, roomTypeInventory, taxCode } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Markets (Unit 8.1): an Indian property starts with INR, the April fiscal year, a GSTIN and GST split
// into CGST and SGST by room-price slab; tax IDs are checked against the property's country; an
// existing Nepal property keeps its taxes.

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_ganga';
const TODAY = '2026-12-07';
const GSTIN = '27AAPFU0939F1ZV';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('markets (Unit 8.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { mumbai: '', kathmandu: '', dlx: '', bar: '', guest: '' };
  const codes: Record<string, string> = {};
  const call = (fn: unknown, input: object, slug = 'mumbai', propertyId = ids.mumbai) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: slug, propertyId, idempotencyKey: crypto.randomUUID(), input });
  const taxesOf = async (folioId: string) =>
    (await db().select({ code: taxCode.code, amount: folioPosting.amountMinor }).from(folioPosting).innerJoin(taxCode, eq(taxCode.id, folioPosting.taxCodeId)).where(and(eq(folioPosting.folioId, folioId), eq(folioPosting.kind, 'tax'))))
      .map(row => [row.code, String(row.amount)])
      .sort();

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Ganga Hotels', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_gm', displayName: 'GM', clerkRole: 'org:member', clerkMembershipId: 'm_gm', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      const [mumbai] = await tx.insert(property).values({ orgId: ORG, slug: 'mumbai', name: 'Hotel Mumbai', country: 'IN', currency: 'INR', timezone: 'Asia/Kolkata', fiscalCalendar: 'april', taxId: GSTIN, currentBusinessDate: TODAY }).returning({ id: property.id });
      const [kathmandu] = await tx.insert(property).values({ orgId: ORG, slug: 'kathmandu', name: 'Hotel Kathmandu', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.mumbai = mumbai!.id;
      ids.kathmandu = kathmandu!.id;
      await tx.insert(propertyMember).values([ids.mumbai, ids.kathmandu].map(propertyId => ({ orgId: ORG, propertyId, userId: 'user_gm', role: 'general_manager' as const, grantedBy: 'x' })));
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.mumbai });
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.kathmandu });
      for (const c of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode).where(eq(chargeCode.propertyId, ids.mumbai))) {
        codes[c.code] = c.id;
      }
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.mumbai, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: 3 }, (_, i) => ({ orgId: ORG, propertyId: ids.mumbai, roomTypeId: ids.dlx, stayDate: day(i), physical: 3 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.mumbai, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 3 }, (_, i) => ({ orgId: ORG, propertyId: ids.mumbai, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 7_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Priya', nationality: 'IN' }).returning({ id: guest.id });
      ids.guest = g!.id;
    });
    h.session = { userId: 'user_gm', orgId: ORG, orgRole: 'org:member' };
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('seeds an Indian property with CGST and SGST and a Nepal one with service charge and VAT', async () => {
    const taxes = await db().select({ propertyId: taxCode.propertyId, code: taxCode.code, rateBps: taxCode.rateBps }).from(taxCode);
    const of = (propertyId: string) => taxes.filter(t => t.propertyId === propertyId).map(t => [t.code, t.rateBps]).sort();

    expect(of(ids.mumbai)).toEqual([['CGST2_5', 250], ['CGST9', 900], ['SGST2_5', 250], ['SGST9', 900]]);
    expect(of(ids.kathmandu)).toEqual([['SC', 1000], ['VAT', 1300]]);

    const payable = await db().select({ code: account.code, name: account.name }).from(account).where(and(eq(account.propertyId, ids.mumbai), eq(account.type, 'liability')));

    expect(payable.map(a => a.name)).toEqual(expect.arrayContaining(['CGST payable', 'SGST payable']));
  });

  it('charges GST by the room-price slab, F&B at 5%, and invoices with the GSTIN in the April year', async () => {
    const booked = await call(createReservation, { guestId: ids.guest, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(0), departure: day(1), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(booked.ok).toBe(true);

    const [w1] = await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, booked.data.id));
    const post = (folioId: string, code: string, unitPrice: string) =>
      call(postCharge, { folioId, chargeCodeId: codes[code], quantity: 1, unitPrice, taxInclusive: false, description: null });

    // ₹7,000 a night: 5% as 2.5 + 2.5
    expect((await post(w1!.id, 'ROOM', '7000')).ok).toBe(true);
    expect(await taxesOf(w1!.id)).toEqual([['CGST2_5', '17500'], ['SGST2_5', '17500']]);

    // ₹9,000 a night: 18% as 9 + 9, on a window of its own
    const w2 = await call(addWindow, { reservationId: booked.data.id, payeeType: 'company', payeeName: 'Ganga Travels', payeePan: GSTIN });

    expect(w2.ok).toBe(true);

    const [second] = await db().select({ id: folio.id }).from(folio).where(and(eq(folio.reservationId, booked.data.id), eq(folio.windowNo, 2)));
    await post(second!.id, 'ROOM', '9000');
    await post(second!.id, 'FOOD', '1000');

    expect(await taxesOf(second!.id)).toEqual([['CGST2_5', '2500'], ['CGST9', '81000'], ['SGST2_5', '2500'], ['SGST9', '81000']]);

    // A buyer's tax ID must be a GSTIN here: a Nepali PAN is refused
    expect(await call(issueInvoice, { folioId: w1!.id, buyerName: '', buyerPan: '601234567' })).toMatchObject({ ok: false, error: { fieldErrors: { buyerPan: ['gstin'] } } });

    const issued = await call(issueInvoice, { folioId: w1!.id, buyerName: '', buyerPan: ' 29aagcb1286q1z0 ' });

    expect(issued.error).toBeUndefined();
    expect(issued).toMatchObject({ ok: true, data: { number: '2026-27-000001', totalMinor: '735000' } });

    const [row] = await db().select().from(invoice).where(eq(invoice.id, issued.data.id));

    expect(row!.seller).toMatchObject({ name: 'Hotel Mumbai', pan: GSTIN, taxIdKind: 'gstin' });
    expect(row!.totals).toMatchObject({ netMinor: '700000', taxableMinor: '700000', totalMinor: '735000' });
  });

  it('checks the property\'s own tax ID against its country', async () => {
    const settings = (taxId: string) => ({ name: 'Hotel', timezone: 'Asia/Kolkata', fiscalCalendar: 'april', checkinTime: '14:00', checkoutTime: '12:00', nightAuditTime: '', taxId, address: {} });

    expect(await call(updatePropertySettings, settings('601234567'))).toMatchObject({ ok: false, error: { fieldErrors: { taxId: ['gstin'] } } });
    expect(await call(updatePropertySettings, settings('601234567'), 'kathmandu', ids.kathmandu)).toMatchObject({ ok: true });
  });
});
