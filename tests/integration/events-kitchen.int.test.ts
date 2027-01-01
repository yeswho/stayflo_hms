import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { closeEvent, createEvent, createVenue, importEventAttendees, linkEventGroup, moveEventMeal, saveEventAttendees, setEventStatus, updateEvent } from '@/features/events/actions';
import { getCateringBoard, getEvent, getEventOfGroup, getGroupPrefill, getLinkableGroups } from '@/features/events/queries';
import { getReports } from '@/features/reports/queries';
import { chargeCode, companyAccount, event, eventMeal, folio, groupBlock, menuCategory, menuItem, organization, orgMember, property, propertyMember, ratePlan } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The kitchen and the paperwork side of events (Unit 14.4, FR-27.4): the catering list of the business
// date's confirmed meals and their moves (kot.prepare), the plates served reaching the close, the guest list
// typed or uploaded, the group block link both ways, and the events report.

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

describe('event kitchen, guest list, groups and report (Unit 14.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', everest: '', company: '', lunch: '', momo: '', food: '', plan: '' };
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const ctx = () => requireTenant('pokhara');
  const setBusinessDate = (date: string) => systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara)));
  const version = async (id: string) => (await db().select({ version: event.version }).from(event).where(eq(event.id, id)))[0]!.version;

  /** A two-day NGO training: the hall each day, lunch for 50 each day, a package of two tea breaks and a projector. */
  const training = (extra: object = {}) => ({
    name: 'Training by NGO X',
    type: 'training',
    companyAccountId: null,
    organiserName: 'NGO X',
    organiserPan: '602345678',
    contactName: 'Sita Sharma',
    contactPhone: '',
    contactEmail: '',
    notes: '',
    specialRequests: '',
    days: [day(10), day(11)].map(date => ({
      date,
      expected: 55,
      guaranteed: 50,
      actual: null,
      sessions: [{ venueId: ids.everest, slot: 'full_day', start: '09:00', end: '17:00', layout: 'classroom', price: '20000' }],
      meals: [{ menuItemId: ids.lunch, time: '12:30', plates: 50, note: '' }],
    })),
    lines: [
      { kind: 'package', description: 'Two tea breaks', chargeCodeId: ids.food, quantity: 1, price: '300', dates: [day(10), day(11)], discount: null },
      { kind: 'extra', description: 'Projector', chargeCodeId: ids.food, quantity: 1, price: '2000', dates: [], discount: null },
    ],
    discount: null,
    freeCancelUntil: null,
    cancelFee: null,
    ...extra,
  });
  const book = async (extra: object = {}) => {
    const result = await call(createEvent, training(extra));

    expect(result.ok, JSON.stringify(result.error)).toBe(true);

    return result.data as { id: string; eventNo: number; version: number };
  };
  const status = async (id: string, change: object) => call(setEventStatus, { id, version: await version(id), ...change });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_gm', 'user_cook'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const scope = { orgId: ORG, propertyId: ids.pokhara };
      await seedAccounting(tx, scope);
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_cook', role: 'kitchen_staff', grantedBy: 'x' },
      ]);
      const [plan] = await tx.insert(ratePlan).values({ ...scope, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.plan = plan!.id;
      const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids.pokhara), eq(chargeCode.code, 'FOOD')));
      ids.food = food!.id;
      const [catering] = await tx.insert(menuCategory).values({ ...scope, name: 'Banquet', kind: 'catering' }).returning({ id: menuCategory.id });
      const [mains] = await tx.insert(menuCategory).values({ ...scope, name: 'Mains' }).returning({ id: menuCategory.id });
      const [lunch] = await tx.insert(menuItem).values({ ...scope, categoryId: catering!.id, name: 'Veg lunch buffet', chargeCodeId: ids.food, priceMinor: 1200_00n, currency: 'NPR', isVeg: true }).returning({ id: menuItem.id });
      const [momo] = await tx.insert(menuItem).values({ ...scope, categoryId: mains!.id, name: 'Chicken momo', chargeCodeId: ids.food, priceMinor: 450_00n, currency: 'NPR' }).returning({ id: menuItem.id });
      ids.lunch = lunch!.id;
      ids.momo = momo!.id;
      const [c] = await tx.insert(companyAccount).values({ ...scope, name: 'NGO X', taxId: '602345678', creditLimitMinor: 10_000_000_00n, createdBy: 'seed' }).returning({ id: companyAccount.id });
      ids.company = c!.id;
    });
    as('user_gm');
    const everest = await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Everest Hall', nameNe: '', capacities: { theatre: 120, classroom: 60 }, halfDay: '12000', fullDay: '20000', evening: '', sort: 1 });
    ids.everest = everest.data.id;
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  const block = async (name: string) => systemTransaction(db(), async (tx) => {
    const [account] = await tx.insert(folio).values({ orgId: ORG, propertyId: ids.pokhara, payeeName: name }).returning({ id: folio.id });
    const [row] = await tx.insert(groupBlock).values({ orgId: ORG, propertyId: ids.pokhara, name, ratePlanId: ids.plan, arrival: day(10), departure: day(12), releaseDate: day(5), folioId: account!.id, createdBy: 'seed' }).returning({ id: groupBlock.id });
    return row!.id;
  });
  const csv = (text: string) => Buffer.from(text, 'utf8').toString('base64');
  const upload = (eventId: string, data: string, format: 'csv' | 'xlsx' = 'csv') => call(importEventAttendees, { eventId, fileName: `guests.${format}`, format, data });

  it('lists only the business date\'s confirmed meals, moves them a step at a time, and the plates served reach the close', async () => {
    const booked = await book();
    const other = await book({ name: 'Board meeting', days: [{ ...training().days[0], date: day(10) }], lines: [] });
    await status(booked.id, { status: 'confirmed' });
    await setBusinessDate(day(10));

    // The other event is still an enquiry: its meal isn't cooked
    as('user_cook');
    const board = await getCateringBoard(await ctx());

    expect(board.tickets).toEqual([expect.objectContaining({ eventNo: booked.eventNo, eventName: 'Training by NGO X', venue: 'Everest Hall', time: '12:30', name: 'Veg lunch buffet', plates: 50, status: 'pending' })]);

    const mealId = board.tickets[0]!.id;
    const move = (input: object) => call(moveEventMeal, { id: mealId, ...input });

    expect(await move({ to: 'ready' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['pending'] } } });
    expect((await move({ to: 'preparing' })).ok).toBe(true);
    expect((await move({ to: 'ready' })).ok).toBe(true);

    // The front desk sees the kitchen but doesn't cook
    as('user_fd');

    expect(await move({ to: 'served', served: 52 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    // A front desk save while the kitchen works keeps how far it got (and doesn't need a reload)
    const before = (await getEvent(await ctx(), booked.id))!;
    const saved = await call(updateEvent, { id: booked.id, version: before.version, event: training({ notes: 'Vegetarian only' }) });

    expect(saved.ok, JSON.stringify(saved.error)).toBe(true);

    const [kept] = await db().select().from(eventMeal).where(eq(eventMeal.id, mealId));

    expect(kept).toMatchObject({ status: 'ready' });
    expect(kept!.preparingAt).not.toBeNull();

    as('user_cook');

    expect((await move({ to: 'served', served: 52 })).ok).toBe(true);
    expect(await move({ to: 'served', served: 52 })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['served'] } } });
    expect((await getCateringBoard(await ctx())).tickets[0]).toMatchObject({ status: 'served', served: 52 });

    // Closing starts from the kitchen's plates served
    as('user_fd');
    await setBusinessDate(day(11));
    const closingDay = (await getEvent(await ctx(), booked.id))!;

    expect(closingDay.fields.days[0]!.meals[0]).toMatchObject({ served: 52, status: 'served' });

    const closed = await call(closeEvent, { id: booked.id, version: closingDay.version, days: closingDay.fields.days.map(d => ({ date: d.date, actual: 50 })), meals: closingDay.fields.days.flatMap(d => d.meals.map(m => ({ id: m.id, served: m.served ?? m.plates }))) });

    expect(closed.ok, JSON.stringify(closed.error)).toBe(true);

    // A completed event's meals don't move
    as('user_cook');
    const secondDay = closingDay.fields.days[1]!.meals[0]!.id;

    expect(await call(moveEventMeal, { id: secondDay, to: 'preparing' })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['completed'] } } });

    void other;
  });

  it('keeps a guest list typed in, or added from a CSV or Excel file, up to 1,000 names', async () => {
    const booked = await book();
    const list = async () => (await getEvent(await ctx(), booked.id))!.attendees;

    expect((await call(saveEventAttendees, { eventId: booked.id, attendees: [{ name: 'Sita Sharma', organisation: 'NGO X', phone: '', email: 'sita@ngo.org' }] })).ok).toBe(true);
    expect(await list()).toEqual([{ name: 'Sita Sharma', organisation: 'NGO X', phone: null, email: 'sita@ngo.org' }]);

    // Headings in any order and case; blank rows skipped; added after the names already there
    const added = await upload(booked.id, csv('Organisation,Full name,Mobile\nNGO X,Ram Thapa,9800000001\n,,\nRed Cross,Gita Rai,\n'));

    expect(added).toMatchObject({ ok: true, data: { added: 2, attendees: 3 } });
    expect((await list()).map(a => [a.name, a.organisation, a.phone])).toEqual([['Sita Sharma', 'NGO X', null], ['Ram Thapa', 'NGO X', '9800000001'], ['Gita Rai', 'Red Cross', null]]);

    // No headings: read as name, organisation, phone, email
    expect(await upload(booked.id, csv('Hari Bista,WWF\nGopal KC,WWF,9811111111\n'))).toMatchObject({ ok: true, data: { added: 2, attendees: 5 } });

    // An Excel file
    const book2 = new ExcelJS.Workbook();
    const sheet = book2.addWorksheet('Guests');
    sheet.addRow(['Name', 'Email']);
    sheet.addRow(['Maya Gurung', 'maya@example.org']);
    const xlsx = Buffer.from(await book2.xlsx.writeBuffer()).toString('base64');

    expect(await upload(booked.id, xlsx, 'xlsx')).toMatchObject({ ok: true, data: { added: 1, attendees: 6 } });

    // Rows without a name or with a bad email name their rows; nothing is added
    expect(await upload(booked.id, csv('Name,Email\nA,a@x.org\n,b@x.org\nC,not-an-email\n'))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { file: ['invalid_rows'], rows: ['3', '4'], count: ['2'] } } });
    expect(await upload(booked.id, csv('\u0000\u0001binary'))).toMatchObject({ ok: false, error: { fieldErrors: { file: ['unreadable'] } } });

    // At most 1,000 names
    const many = `Name\n${Array.from({ length: 996 }, (_, i) => `Guest ${i + 1}`).join('\n')}\n`;

    expect(await upload(booked.id, csv(many))).toMatchObject({ ok: false, error: { fieldErrors: { file: ['too_many'], room: ['994'] } } });
    expect((await list()).length).toBe(6);
    expect(await call(saveEventAttendees, { eventId: booked.id, attendees: Array.from({ length: 1001 }, (_, i) => ({ name: `G${i}`, organisation: '', phone: '', email: '' })) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    // A cancelled event's list is kept as it was
    await status(booked.id, { status: 'cancelled', reason: 'Funding fell through' });

    expect(await upload(booked.id, csv('Name\nLate guest\n'))).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('links a group block both ways, one event to a block, and starts one from the event', async () => {
    const booked = await book();
    const other = await book({ name: 'Wedding' });
    const wedding = await block('NGO X trainees');

    // Starting one: the event's name, nights from its first day to the morning after its last, its contact
    expect(await getGroupPrefill(await ctx(), booked.id)).toMatchObject({ eventId: booked.id, name: 'Training by NGO X', arrival: day(10), departure: day(12), contactName: 'Sita Sharma' });
    expect(await getLinkableGroups(await ctx(), booked.id)).toEqual([expect.objectContaining({ id: wedding, name: 'NGO X trainees' })]);
    expect((await call(linkEventGroup, { id: booked.id, groupBlockId: wedding })).ok).toBe(true);
    expect((await getEvent(await ctx(), booked.id))!.group).toMatchObject({ id: wedding, name: 'NGO X trainees', status: 'open' });
    expect(await getEventOfGroup(await ctx(), wedding)).toMatchObject({ id: booked.id, eventNo: booked.eventNo });
    expect(await getGroupPrefill(await ctx(), booked.id)).toBeNull();

    // A block serves one event
    expect(await call(linkEventGroup, { id: other.id, groupBlockId: wedding })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { groupBlockId: ['taken'], eventNo: [String(booked.eventNo)] } } });
    expect(await getLinkableGroups(await ctx(), other.id)).toEqual([]);

    // The link doesn't change the event's version: the open form still saves
    const v = await version(booked.id);

    expect(v).toBe(booked.version);

    expect((await call(linkEventGroup, { id: booked.id, groupBlockId: null })).ok).toBe(true);
    expect(await getEventOfGroup(await ctx(), wedding)).toBeNull();
    expect(await call(linkEventGroup, { id: booked.id, groupBlockId: crypto.randomUUID() })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('reports events by type and status with the people billed and the charges before tax', async () => {
    const done = await book();
    const lost = await book({ name: 'Board meeting', type: 'meeting', days: [{ ...training().days[0], date: day(20), guaranteed: 10, expected: 12, meals: [] }], lines: [] });
    await book({ name: 'Later training', days: [{ ...training().days[0], date: day(40) }], lines: [] });
    await status(done.id, { status: 'confirmed' });
    await status(lost.id, { status: 'lost', reason: 'Went elsewhere' });
    await setBusinessDate(day(11));
    const detail = (await getEvent(await ctx(), done.id))!;
    const closed = await call(closeEvent, { id: done.id, version: detail.version, days: [{ date: day(10), actual: 55 }, { date: day(11), actual: 40 }], meals: detail.fields.days.flatMap(d => d.meals.map(m => ({ id: m.id, served: m.plates }))) });

    expect(closed.ok, JSON.stringify(closed.error)).toBe(true);

    as('user_gm');
    const report = await getReports(await ctx(), { report: 'events', from: day(0), to: day(30) });

    // In the order types are listed. Billed 55 + 50; hall 40,000 + lunch 100 plates 120,000 + tea breaks 105 × 300 + projector 2,000
    expect(report.table.rows).toEqual([
      { type: 'training', status: 'completed', events: 1, event_days: 2, guaranteed: 100, headcount: 105, revenue: '19350000', costs: '0', margin: '19350000' },
      { type: 'meeting', status: 'lost', events: 1, event_days: 1, guaranteed: 10, headcount: 10, revenue: '0', costs: '0', margin: '0' },
    ]);
    expect(report.table.totals).toMatchObject({ events: 2, headcount: 115, revenue: '19350000', costs: '0', margin: '19350000' });
  });
});
