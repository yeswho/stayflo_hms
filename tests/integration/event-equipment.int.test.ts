import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { createEquipmentItem, createEvent, createVenue, setEquipmentItemActive, setEventStatus, updateEquipmentItem, updateEvent } from '@/features/events/actions';
import { getEquipmentItems, getEvent, getEventCosts, getEventFormOptions } from '@/features/events/queries';
import { recordBill, recordExpense, reverseExpense, saveVendor } from '@/features/payables/actions';
import { runReport } from '@/features/reports/service/reports';
import { account, event, eventSession, eventSessionEquipment, expenseCategory, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Shared event equipment and event costs end to end (Unit 15.6, FR-28.6): set up under Settings → Venues,
// booked by sessions, warned while open and refused once confirmed (by the service, and by the trigger
// when the service is bypassed), the peak counted rather than every overlap summed; expenses and bill lines
// recorded for an event, its costs and margin, and the events report.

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
const DAY = addDays(TODAY, 2);
type Result = { ok: boolean; data?: any; error?: any };

describe('shared event equipment and event costs (Unit 15.6)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', everest: '', annapurna: '', lawn: '', rooftop: '', projector: '', chairs: '' };
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const session = (venueId: string, start: string, end: string, equipment: { itemId: string; quantity: number }[] = []) =>
    ({ venueId, slot: 'custom', start, end, layout: 'theatre', price: '10000', equipment });
  const fields = (name: string, sessions: object[]) => ({
    name,
    type: 'training',
    companyAccountId: null,
    organiserName: 'NGO X',
    organiserPan: '',
    contactName: 'Sita Sharma',
    contactPhone: '',
    contactEmail: '',
    notes: '',
    specialRequests: '',
    days: [{ date: DAY, expected: 30, guaranteed: 30, actual: null, sessions }],
    freeCancelUntil: addDays(TODAY, 60),
  });
  const book = async (name: string, sessions: object[]) => {
    const result = await call(createEvent, fields(name, sessions));

    expect(result, JSON.stringify(result.error ?? null)).toMatchObject({ ok: true });

    return result.data as { id: string; eventNo: number; version: number; warnings: any[] };
  };
  const version = async (id: string) => (await db().select({ version: event.version }).from(event).where(eq(event.id, id)))[0]!.version;
  const confirm = async (id: string) => call(setEventStatus, { id, version: await version(id), status: 'confirmed' });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_gm'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, { orgId: ORG, propertyId: ids.pokhara });
    });
    as('user_gm');
    const venue = async (name: string) => (await call(createVenue, { category: 'conference_hall', equipment: [], name, nameNe: '', capacities: { theatre: 100 }, halfDay: '', fullDay: '10000', evening: '', sort: 0 })).data.id as string;
    ids.everest = await venue('Everest Hall');
    ids.annapurna = await venue('Annapurna Room');
    ids.lawn = await venue('Garden Lawn');
    ids.rooftop = await venue('Rooftop');
    ids.projector = (await call(createEquipmentItem, { name: 'Projector', nameNe: 'प्रोजेक्टर', quantity: 1 })).data.id;
    ids.chairs = (await call(createEquipmentItem, { name: 'Banquet chair', nameNe: '', quantity: 100 })).data.id;
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('keeps shared equipment under inventory.manage: unique names, fewer allowed, switched off not deleted', async () => {
    expect(await call(createEquipmentItem, { name: 'Microphone', nameNe: '', quantity: 4 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect(await call(createEquipmentItem, { name: 'projector', nameNe: '', quantity: 2 })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });
    expect(await call(createEquipmentItem, { name: 'Microphone', nameNe: '', quantity: 0 })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await call(updateEquipmentItem, { id: ids.chairs, name: 'Banquet chair', nameNe: 'कुर्सी', quantity: 80 })).ok).toBe(true);
    expect((await call(setEquipmentItemActive, { id: ids.projector, active: false })).ok).toBe(true);

    const items = await getEquipmentItems(await requireTenant('pokhara'));

    expect(items.map(i => [i.name, i.nameNe, i.quantity, i.isActive])).toEqual([['Banquet chair', 'कुर्सी', 80, true], ['Projector', 'प्रोजेक्टर', 1, false]]);

    as('user_fd');

    // A switched-off item can't be booked anew
    expect(await call(createEvent, fields('Workshop', [session(ids.everest, '09:00', '17:00', [{ itemId: ids.projector, quantity: 1 }])]))).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', fieldErrors: { 'days.0.sessions.0.equipment.0.itemId': ['inactive'] } },
    });
  });

  it('can\'t promise the only projector to two trainings at once: warned while open, refused once confirmed', async () => {
    const first = await book('Training A', [session(ids.everest, '09:00', '17:00', [{ itemId: ids.projector, quantity: 1 }])]);

    expect(first.warnings).toEqual([]);

    const second = await book('Training B', [session(ids.annapurna, '10:00', '12:00', [{ itemId: ids.projector, quantity: 1 }])]);

    expect(second.warnings).toEqual([{ kind: 'equipment', date: DAY, item: 'Projector', itemNe: 'प्रोजेक्टर', owned: 1, booked: 2, events: [{ eventNo: first.eventNo, eventName: 'Training A', status: 'enquiry' }] }]);

    // The event page warns too, and the form knows what the other event books
    const tenant = await requireTenant('pokhara');

    expect((await getEvent(tenant, first.id))!.warnings).toMatchObject([{ kind: 'equipment', booked: 2, events: [{ eventNo: second.eventNo }] }]);
    expect((await getEventFormOptions(tenant, second.id)).bookings).toMatchObject([{ itemId: ids.projector, quantity: 1, held: false, eventNo: first.eventNo }]);

    expect((await confirm(first.id)).ok).toBe(true);
    expect(await confirm(second.id)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', fieldErrors: { equipment: ['short'], item: ['Projector'], owned: ['1'], eventNo: [String(first.eventNo)], eventName: ['Training A'] } },
    });

    // Still open, it can be saved (warned); moved to after the first ends, it can be confirmed
    const moved = await call(updateEvent, { id: second.id, version: await version(second.id), event: fields('Training B', [session(ids.annapurna, '17:00', '19:00', [{ itemId: ids.projector, quantity: 1 }])]) });

    expect(moved).toMatchObject({ ok: true, data: { warnings: [] } });
    expect((await confirm(second.id)).ok).toBe(true);

    // A confirmed event can't take the projector back into the first's hours
    expect(await call(updateEvent, { id: second.id, version: await version(second.id), event: fields('Training B', [session(ids.annapurna, '16:00', '19:00', [{ itemId: ids.projector, quantity: 1 }])]) })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT', fieldErrors: { 'days.0.sessions.0.equipment.0.quantity': ['short', '1'] } },
    });
  });

  it('counts the most in use at once, not every overlap summed, and the trigger refuses what the service is bypassed for', async () => {
    const morning = await book('Morning', [session(ids.everest, '09:00', '12:00', [{ itemId: ids.chairs, quantity: 60 }])]);
    const afternoon = await book('Afternoon', [session(ids.annapurna, '13:00', '17:00', [{ itemId: ids.chairs, quantity: 60 }])]);

    expect((await confirm(morning.id)).ok).toBe(true);
    expect((await confirm(afternoon.id)).ok).toBe(true);

    // 11:00–14:00 overlaps both, but never both at once: 30 more chairs peak at 90
    const lunch = await book('Lunch', [session(ids.lawn, '11:00', '14:00', [{ itemId: ids.chairs, quantity: 30 }])]);

    expect(lunch.warnings).toEqual([]);
    expect((await confirm(lunch.id)).ok).toBe(true);

    // 50 more would make 110 at 11:00
    const more = await book('More', [session(ids.rooftop, '10:00', '11:30', [{ itemId: ids.chairs, quantity: 20 }])]);

    expect(more.warnings).toMatchObject([{ kind: 'equipment', item: 'Banquet chair', owned: 100, booked: 110 }]);
    expect(await confirm(more.id)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { equipment: ['short'] } } });

    // Written straight to the table for a confirmed session, the trigger refuses it
    const [held] = await db().select({ id: eventSession.id }).from(eventSession).where(eq(eventSession.eventId, lunch.id));
    const bypass = tenantTransaction(db(), { orgId: ORG }, tx => tx.update(eventSessionEquipment).set({ quantity: 50 }).where(eq(eventSessionEquipment.sessionId, held!.id)));

    await expect(bypass).rejects.toMatchObject({ cause: { constraint: 'event_equipment_owned' } });

    // And confirming through a direct update of the session too
    const [other] = await db().select({ id: eventSession.id }).from(eventSession).where(eq(eventSession.eventId, more.id));
    const force = tenantTransaction(db(), { orgId: ORG }, tx => tx.update(eventSession).set({ blocksVenue: true }).where(eq(eventSession.id, other!.id)));

    await expect(force).rejects.toMatchObject({ cause: { constraint: 'event_equipment_owned' } });
  });

  it('shows each event\'s costs and margin from expenses and bill lines recorded for it, and the events report', async () => {
    const training = await book('Costed training', [session(ids.everest, '09:00', '17:00')]);

    as('user_gm');
    const code = async (c: string) => (await db().select({ id: account.id }).from(account).where(and(eq(account.propertyId, ids.pokhara), eq(account.code, c))))[0]!.id;
    const category = (await db().select({ id: expenseCategory.id }).from(expenseCategory).where(and(eq(expenseCategory.propertyId, ids.pokhara), eq(expenseCategory.name, 'Transport and taxi'))))[0]!.id;
    const seller = (await call(saveVendor, { id: null, name: 'Phool Bazar', taxId: '600000002', vatRegistered: true, contactName: '', phone: '', email: '', address: '', paymentTermsDays: 30, defaultAccountId: null, isActive: true })).data;
    const expense = (over: object = {}) => ({ description: 'Flowers for the stage', categoryId: category, total: '1130', vat: '130', method: 'cash', vendorId: seller.id, payee: '', payeeTaxId: '', reference: '', note: 'Flowers for the stage', receiptKey: null, eventId: training.id, ...over });

    expect(await call(recordExpense, expense())).toMatchObject({ ok: true });

    const undone = await call(recordExpense, expense({ note: 'Entered twice' }));

    expect((await call(reverseExpense, { expenseId: undone.data.id, reason: 'Entered twice' })).ok).toBe(true);

    const line = { accountId: await code('5400'), expenseCategoryId: null, description: 'Stage decoration', quantity: '1', unitPrice: '5000', vat: '650', eventId: training.id };

    expect(await call(recordBill, { vendorId: seller.id, billNumber: 'D-1', billDate: TODAY, dueDate: '', note: '', attachmentKey: null, lines: [line, { ...line, description: 'Not for the event', eventId: null }] })).toMatchObject({ ok: true });

    // Another property's event, or a made-up one, is refused
    expect(await call(recordExpense, expense({ eventId: crypto.randomUUID() }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND', fieldErrors: { eventId: ['not_found'] } } });

    const costs = (await getEventCosts(await requireTenant('pokhara'), training.id))!;

    expect(costs.items.map(i => [i.source, i.description, i.payee, i.amount])).toEqual([
      ['expense', 'Flowers for the stage', 'Phool Bazar', '1000.00'],
      ['bill', 'Stage decoration', 'Phool Bazar', '5000.00'],
    ]);
    expect(costs).toMatchObject({ total: '6000.00', revenue: '10000.00', estimated: true, margin: '4000.00', marginBps: 4000 });

    const scope = { orgId: ORG, propertyId: ids.pokhara };
    const report = await tenantTransaction(db(), scope, tx => runReport(tx, scope, { report: 'events', from: TODAY, to: addDays(TODAY, 10) }));

    expect(report.rows).toEqual([expect.objectContaining({ type: 'training', events: 1, revenue: '0', costs: '600000', margin: '-600000' })]);
    expect(report.totals).toMatchObject({ costs: '600000', margin: '-600000' });
  });
});
