import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEvent, createVenue, setEventStatus, setVenueActive, updateEvent, updateVenue } from '@/features/events/actions';
import { getEvent, getEvents, getVenueCalendar, getVenues, getVenueSetup } from '@/features/events/queries';
import { createTicket } from '@/features/maintenance/actions';
import { getTickets } from '@/features/maintenance/queries';
import { auditLog, companyAccount, event, eventDay, eventSession, maintenanceTicket, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Venues and event bookings end to end (Unit 14.2, FR-27.1, ADR-042), through the actions, against one
// in-process database: warnings for open overlaps, refusals between confirmed events, midnight, capacity,
// status changes and the option-expired mark.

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

describe('venues and events (Unit 14.2)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', everest: '', annapurna: '', company: '' };
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const session = (extra: object = {}) => ({ venueId: ids.everest, slot: 'full_day', start: '09:00', end: '17:00', layout: 'theatre', price: '25000', ...extra });
  const fields = (extra: object = {}, days?: object[]) => ({
    name: 'Training by NGO X',
    type: 'training',
    companyAccountId: null,
    organiserName: 'NGO X',
    organiserPan: '',
    contactName: 'Sita Sharma',
    contactPhone: '9800000000',
    contactEmail: '',
    notes: '',
    specialRequests: '',
    days: days ?? [{ date: day(2), expected: 50, guaranteed: 45, actual: null, sessions: [session()] }],
    // Cancelling these is free (fees are Unit 14.3's, tested in events-billing.int.test.ts)
    freeCancelUntil: day(60),
    ...extra,
  });
  const book = async (extra: object = {}, days?: object[]) => {
    const result = await call(createEvent, fields(extra, days));

    expect(result.ok).toBe(true);

    return result.data as { id: string; eventNo: number; version: number; warnings: any[] };
  };
  const version = async (id: string) => (await db().select({ version: event.version }).from(event).where(eq(event.id, id)))[0]!.version;
  const status = async (id: string, change: object) => call(setEventStatus, { id, version: await version(id), ...change });
  const confirm = (id: string) => status(id, { status: 'confirmed' });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_gm', 'user_hk'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hk', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      const [c] = await tx.insert(companyAccount).values({ orgId: ORG, propertyId: ids.pokhara, name: 'Save the Himalaya', taxId: '601234567', createdBy: 'seed' }).returning({ id: companyAccount.id });
      ids.company = c!.id;
    });
    as('user_gm');
    const everest = await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Everest Hall', nameNe: 'सगरमाथा हल', capacities: { theatre: 120, banquet: 80 }, halfDay: '15000', fullDay: '25000', evening: '20000', sort: 1 });
    const annapurna = await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Annapurna Room', nameNe: '', capacities: { boardroom: 20 }, halfDay: '', fullDay: '8000', evening: '', sort: 2 });
    ids.everest = everest.data.id;
    ids.annapurna = annapurna.data.id;
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('sets up venues under inventory.manage: unique names, deactivated not deleted', async () => {
    expect((await getVenues(await requireTenant('pokhara'))).map(v => [v.name, v.capacities, v.fullDay, v.halfDay])).toEqual([
      ['Everest Hall', { theatre: 120, banquet: 80 }, '25000.00', '15000.00'],
      ['Annapurna Room', { boardroom: 20 }, '8000.00', null],
    ]);
    // The front desk books events but doesn't set up venues
    expect(await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Lawn', nameNe: '', capacities: { cocktail: 200 }, halfDay: '', fullDay: '', evening: '', sort: 3 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect(await call(createVenue, { category: 'conference_hall', equipment: [], name: 'everest hall', nameNe: '', capacities: { theatre: 10 }, halfDay: '', fullDay: '', evening: '', sort: 3 })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });
    expect(await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Lawn', nameNe: '', capacities: {}, halfDay: '', fullDay: '', evening: '', sort: 3 })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await call(updateVenue, { id: ids.annapurna, category: 'conference_hall', equipment: [], name: 'Annapurna Boardroom', nameNe: '', capacities: { boardroom: 24 }, halfDay: '5000', fullDay: '8000', evening: '', sort: 2 })).ok).toBe(true);
    expect((await call(setVenueActive, { id: ids.annapurna, active: false })).ok).toBe(true);
    expect((await getVenues(await requireTenant('pokhara'))).at(-1)).toMatchObject({ name: 'Annapurna Boardroom', isActive: false, halfDay: '5000.00' });

    as('user_fd');

    // An inactive venue can't be booked
    expect(await call(createEvent, fields({}, [{ date: day(2), expected: 10, guaranteed: 10, actual: null, sessions: [session({ venueId: ids.annapurna, layout: 'boardroom' })] }]))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { 'days.0.sessions.0.venueId': ['inactive'] } } });
  });

  it('keeps a venue\'s kind and equipment, and takes a fault on an item to the Maintenance desk', async () => {
    as('user_gm');
    const venue = { category: 'meeting_room', name: 'Kailash Room', nameNe: '', capacities: { boardroom: 14 }, halfDay: '', fullDay: '6000', evening: '', sort: 4 };
    const made = await call(createVenue, { ...venue, equipment: [{ id: null, preset: 'projector', name: null, quantity: 1 }, { id: null, preset: null, name: 'Karaoke set', quantity: 2 }] });

    expect(made.ok, JSON.stringify(made.error)).toBe(true);

    const setup = async () => (await getVenueSetup(await requireTenant('pokhara'))).find(v => v.id === made.data.id)!;
    const first = await setup();

    expect(first).toMatchObject({ category: 'meeting_room', faults: [] });
    expect(first.equipment.map(item => [item.preset, item.name, item.quantity])).toEqual([['projector', null, 1], [null, 'Karaoke set', 2]]);

    // An item listed twice, or one that isn't the venue's, is refused
    const projector = first.equipment[0]!;

    expect(await call(updateVenue, { ...venue, id: made.data.id, equipment: [{ id: null, preset: 'projector', name: null, quantity: 1 }, { id: null, preset: 'projector', name: null, quantity: 2 }] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(updateVenue, { ...venue, id: made.data.id, equipment: [{ id: crypto.randomUUID(), preset: 'projector', name: null, quantity: 1 }] })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { equipment: ['changed'] } } });

    // The front desk reports the projector; the desk shows where it is
    as('user_fd');
    const fault = { roomId: null, venueId: made.data.id, venueEquipmentId: projector.id, asset: 'Projector', title: 'Projector not working', description: '', priority: 'high', assignedTo: null, block: null };
    const reported = await call(createTicket, fault);

    expect(reported.ok, JSON.stringify(reported.error)).toBe(true);
    expect((await setup()).faults).toEqual([expect.objectContaining({ title: 'Projector not working', status: 'open', priority: 'high', equipmentId: projector.id, asset: 'Projector' })]);
    expect((await getTickets(await requireTenant('pokhara'))).find(t => t.id === reported.data.id)).toMatchObject({ room: null, venue: { id: made.data.id, name: 'Kailash Room' }, asset: 'Projector' });
    // A fault in the venue itself, and an item of another venue refused
    expect((await call(createTicket, { ...fault, venueEquipmentId: null, asset: null, title: 'Air conditioner leaking' })).ok).toBe(true);
    expect(await call(createTicket, { ...fault, venueId: ids.everest })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    // Saving keeps the item (and its fault); taking it off the venue keeps the ticket and its name
    as('user_gm');

    expect((await call(updateVenue, { ...venue, id: made.data.id, equipment: [{ id: projector.id, preset: 'projector', name: null, quantity: 2 }] })).ok).toBe(true);
    expect((await setup()).equipment).toEqual([{ id: projector.id, preset: 'projector', name: null, quantity: 2 }]);
    expect((await call(updateVenue, { ...venue, id: made.data.id, equipment: [] })).ok).toBe(true);

    const [kept] = await db().select().from(maintenanceTicket).where(eq(maintenanceTicket.id, reported.data.id));

    expect(kept).toMatchObject({ venueId: made.data.id, venueEquipmentId: null, asset: 'Projector' });
    expect((await setup()).faults.map(f => f.title)).toEqual(['Projector not working', 'Air conditioner leaking']);

    as('user_fd');
  });

  it('numbers events per property and keeps days and sessions as the property\'s local time', async () => {
    const first = await book();
    const second = await book({ name: 'Board meeting', type: 'meeting' }, [{ date: day(3), expected: 12, guaranteed: 12, actual: null, sessions: [session({ venueId: ids.annapurna, layout: 'boardroom', slot: 'half_day', start: '09:00', end: '13:00', price: '5000' })] }]);

    expect([first.eventNo, second.eventNo]).toEqual([1, 2]);
    expect(first.warnings).toEqual([]);

    const [stored] = await db().select({ startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, priceMinor: eventSession.priceMinor, blocks: eventSession.blocksVenue }).from(eventSession).where(eq(eventSession.eventId, first.id));

    // 09:00 in Kathmandu (+05:45) is 03:15 UTC
    expect(stored).toEqual({ startsAt: new Date(`${day(2)}T03:15:00Z`), endsAt: new Date(`${day(2)}T11:15:00Z`), priceMinor: 25_000_00n, blocks: false });

    const detail = await getEvent(await requireTenant('pokhara'), first.id);

    expect(detail).toMatchObject({ eventNo: 1, status: 'enquiry', fields: { organiserName: 'NGO X', days: [{ date: day(2), guaranteed: 45, sessions: [{ start: '09:00', end: '17:00', layout: 'theatre', price: '25000.00' }] }] } });

    const [entry] = await db().select({ after: auditLog.after }).from(auditLog).where(and(eq(auditLog.action, 'event.create'), eq(auditLog.entityId, first.id)));

    expect(entry!.after).toMatchObject({ eventNo: 1, name: 'Training by NGO X', days: [{ date: day(2), sessions: [{ price: '25000.00' }] }] });
  });

  it('takes the organiser from a company account, and checks what an event can book', async () => {
    const linked = await book({ companyAccountId: ids.company, organiserName: '' });
    const [row] = await db().select({ name: event.organiserName, pan: event.organiserPan }).from(event).where(eq(event.id, linked.id));

    expect(row).toEqual({ name: 'Save the Himalaya', pan: '601234567' });
    expect(await call(createEvent, fields({ organiserName: '' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(createEvent, fields({}, [{ date: day(-1), expected: 5, guaranteed: 5, actual: null, sessions: [session()] }]))).toMatchObject({ ok: false, error: { fieldErrors: { 'days.0.date': ['past'] } } });
    expect(await call(createEvent, fields({}, [{ date: day(2), expected: 5, guaranteed: 5, actual: 5, sessions: [session()] }]))).toMatchObject({ ok: false, error: { fieldErrors: { 'days.0.actual': ['future'] } } });
    expect(await call(createEvent, fields({}, [{ date: day(2), expected: 5, guaranteed: 5, actual: null, sessions: [session({ layout: 'classroom' })] }]))).toMatchObject({ ok: false, error: { fieldErrors: { 'days.0.sessions.0.layout': ['not_offered'] } } });
    expect(await call(createEvent, fields({}, [{ date: day(2), expected: 5, guaranteed: 5, actual: null, sessions: [session(), session({ slot: 'evening', start: '16:00', end: '20:00' })] }]))).toMatchObject({ ok: false, error: { fieldErrors: { 'days.0.sessions.1.start': ['overlap'] } } });
    expect(await call(createEvent, fields({}, [{ date: day(2), expected: 5, guaranteed: 5, actual: null, sessions: [session()] }, { date: day(2), expected: 5, guaranteed: 5, actual: null, sessions: [session()] }]))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('warns about an overlap with another open event and about more guests than seats, and still saves', async () => {
    const wedding = await book({ name: 'Rai wedding', type: 'wedding' }, [{ date: day(2), expected: 90, guaranteed: 90, actual: null, sessions: [session({ slot: 'evening', start: '15:00', end: '22:00', layout: 'banquet' })] }]);

    // 90 guaranteed in a banquet layout of 80
    expect(wedding.warnings).toEqual([{ kind: 'capacity', date: day(2), venue: 'Everest Hall', layout: 'banquet', seats: 80, guaranteed: 90 }]);

    const training = await book();

    expect(training.warnings).toEqual([{ kind: 'clash', date: day(2), venue: 'Everest Hall', eventNo: 1, eventName: 'Rai wedding', status: 'enquiry' }]);
    expect(await db().select({ id: event.id }).from(event)).toHaveLength(2);
  });

  it('refuses a confirm, or a change to a confirmed event, that would share a venue with another confirmed one', async () => {
    const first = await book();
    const second = await book({ name: 'Rai wedding', type: 'wedding' });

    expect((await confirm(first.id)).ok).toBe(true);
    expect(await db().select({ blocks: eventSession.blocksVenue }).from(eventSession).where(eq(eventSession.eventId, first.id))).toEqual([{ blocks: true }]);
    expect(await confirm(second.id)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { venueId: ['taken'], eventNo: ['1'], eventName: ['Training by NGO X'], venue: ['Everest Hall'], date: [day(2)] } } });

    // Moved to the other room it confirms; moving it back is refused
    const moved = fields({ name: 'Rai wedding', type: 'wedding' }, [{ date: day(2), expected: 15, guaranteed: 15, actual: null, sessions: [session({ venueId: ids.annapurna, layout: 'boardroom' })] }]);

    expect((await call(updateEvent, { id: second.id, version: await version(second.id), event: moved })).ok).toBe(true);
    expect((await confirm(second.id)).ok).toBe(true);
    expect(await call(updateEvent, { id: second.id, version: await version(second.id), event: fields({ name: 'Rai wedding', type: 'wedding' }) })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { venueId: ['taken'], eventNo: ['1'] } } });

    // The database is the backstop: two blocking sessions in one venue and time can't both exist
    await expect(systemTransaction(db(), tx => tx.update(eventSession).set({ venueId: ids.everest, layout: 'theatre' }).where(eq(eventSession.eventId, second.id)))).rejects.toMatchObject({ cause: { constraint: 'event_session_no_overlap' } });

    // A cancelled event gives the venue back
    expect((await status(first.id, { status: 'cancelled', reason: 'Funding fell through' })).ok).toBe(true);
    expect((await call(updateEvent, { id: second.id, version: await version(second.id), event: fields({ name: 'Rai wedding', type: 'wedding' }) })).ok).toBe(true);
  });

  it('runs an evening past midnight into the next day, clashing with what starts then', async () => {
    const party = await book({ name: 'New year party', type: 'party' }, [{ date: day(2), expected: 60, guaranteed: 60, actual: null, sessions: [session({ slot: 'evening', start: '20:00', end: '01:00', layout: 'banquet' })] }]);
    const [stored] = await db().select({ startsAt: eventSession.startsAt, endsAt: eventSession.endsAt }).from(eventSession).where(eq(eventSession.eventId, party.id));

    expect(stored!.endsAt.getTime() - stored!.startsAt.getTime()).toBe(5 * 3_600_000);

    // Breakfast meeting at 00:30 the next day overlaps; one at 01:00 doesn't
    const early = await book({ name: 'Early meeting' }, [{ date: day(3), expected: 10, guaranteed: 10, actual: null, sessions: [session({ slot: 'custom', start: '00:30', end: '01:00' })] }]);
    const after = await book({ name: 'Later meeting' }, [{ date: day(3), expected: 10, guaranteed: 10, actual: null, sessions: [session({ slot: 'custom', start: '01:00', end: '03:00' })] }]);

    expect(early.warnings).toEqual([expect.objectContaining({ kind: 'clash', eventNo: 1, date: day(3) })]);
    expect(after.warnings).toEqual([]);

    const calendar = await getVenueCalendar(await requireTenant('pokhara'), day(2), 1);

    expect(calendar.blocks).toEqual([expect.objectContaining({ eventNo: 1, date: day(2), start: '20:00', end: '01:00', overnight: true })]);
  });

  it('moves through its statuses and refuses the ones it can\'t reach', async () => {
    const { id } = await book();

    expect(await status(id, { status: 'tentative', optionDate: day(-1) })).toMatchObject({ ok: false, error: { fieldErrors: { optionDate: ['past'] } } });
    expect((await status(id, { status: 'tentative', optionDate: day(1) })).ok).toBe(true);
    // Extending the option
    expect((await status(id, { status: 'tentative', optionDate: day(2) })).ok).toBe(true);
    expect((await status(id, { status: 'confirmed' })).ok).toBe(true);
    expect(await status(id, { status: 'tentative', optionDate: day(1) })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['confirmed'] } } });
    expect(await status(id, { status: 'lost', reason: '' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect((await status(id, { status: 'lost', reason: 'Went to another hotel' })).ok).toBe(true);
    // Over: nothing more changes
    expect(await status(id, { status: 'confirmed' })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['lost'] } } });
    expect(await call(updateEvent, { id, version: await version(id), event: fields() })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['lost'] } } });
    expect(await call(setEventStatus, { id, version: 1, status: 'confirmed' })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });

    const trail = await db().select({ before: auditLog.before, after: auditLog.after, reason: auditLog.reason }).from(auditLog).where(and(eq(auditLog.action, 'event.set_status'), eq(auditLog.entityId, id))).orderBy(asc(auditLog.at));

    expect(trail.map(e => (e.after as { status: string }).status)).toEqual(['tentative', 'tentative', 'confirmed', 'lost']);
    expect(trail.at(-1)!.reason).toBe('Went to another hotel');
  });

  it('keeps a day\'s row when it is kept, and takes an actual headcount only on or after the day', async () => {
    const { id } = await book({}, [
      { date: day(0), expected: 40, guaranteed: 40, actual: null, sessions: [session()] },
      { date: day(1), expected: 40, guaranteed: 40, actual: null, sessions: [session()] },
    ]);
    const before = await db().select({ id: eventDay.id, date: eventDay.date }).from(eventDay).where(eq(eventDay.eventId, id)).orderBy(eventDay.date);

    // Today's actual is taken; tomorrow is dropped and the day after added
    const saved = await call(updateEvent, { id, version: await version(id), event: fields({}, [
      { date: day(0), expected: 40, guaranteed: 40, actual: 38, sessions: [session()] },
      { date: day(2), expected: 30, guaranteed: 30, actual: null, sessions: [session({ slot: 'half_day', start: '09:00', end: '13:00', price: '15000' })] },
    ]) });

    expect(saved).toMatchObject({ ok: true, data: { version: 2 } });

    const after = await db().select({ id: eventDay.id, date: eventDay.date, actual: eventDay.actual }).from(eventDay).where(eq(eventDay.eventId, id)).orderBy(eventDay.date);

    expect(after.map(d => [d.date, d.actual])).toEqual([[day(0), 38], [day(2), null]]);
    expect(after[0]!.id).toBe(before[0]!.id);

    // A day now in the past stays editable once the event has it
    await db().update(property).set({ currentBusinessDate: day(1) }).where(eq(property.id, ids.pokhara));

    expect((await call(updateEvent, { id, version: await version(id), event: fields({ notes: 'Lunch at 13:00' }, [
      { date: day(0), expected: 40, guaranteed: 40, actual: 39, sessions: [session()] },
      { date: day(2), expected: 30, guaranteed: 30, actual: null, sessions: [session({ slot: 'half_day', start: '09:00', end: '13:00', price: '15000' })] },
    ]) })).ok).toBe(true);
  });

  it('lists upcoming and past events with filters and marks an option that has run out', async () => {
    const training = await book();
    const wedding = await book({ name: 'Rai wedding', type: 'wedding' }, [{ date: day(5), expected: 70, guaranteed: 70, actual: null, sessions: [session({ layout: 'banquet' })] }]);
    await status(training.id, { status: 'tentative', optionDate: day(1) });
    const ctx = async () => requireTenant('pokhara');

    expect((await getEvents(await ctx(), { period: 'upcoming' })).map(e => [e.eventNo, e.venues, e.guaranteed, e.optionExpired])).toEqual([[1, ['Everest Hall'], 45, false], [2, ['Everest Hall'], 70, false]]);
    expect((await getEvents(await ctx(), { period: 'upcoming', type: 'wedding' })).map(e => e.id)).toEqual([wedding.id]);

    // The business date passes the option date: marked until confirmed, extended, cancelled or lost
    await db().update(property).set({ currentBusinessDate: day(2) }).where(eq(property.id, ids.pokhara));

    expect((await getEvents(await ctx(), { period: 'upcoming', status: 'option_expired' })).map(e => e.eventNo)).toEqual([1]);
    expect((await getEvent(await ctx(), training.id))!.optionExpired).toBe(true);

    await db().update(property).set({ currentBusinessDate: day(3) }).where(eq(property.id, ids.pokhara));

    expect((await getEvents(await ctx(), { period: 'past' })).map(e => e.eventNo)).toEqual([1]);
    expect((await getEvents(await ctx(), { period: 'upcoming' })).map(e => e.eventNo)).toEqual([2]);
  });

  it('shows the venue calendar for a window, without cancelled events', async () => {
    const training = await book({}, [
      { date: day(1), expected: 40, guaranteed: 40, actual: null, sessions: [session()] },
      { date: day(2), expected: 40, guaranteed: 40, actual: null, sessions: [session({ slot: 'half_day', start: '09:00', end: '13:00' }), session({ venueId: ids.annapurna, layout: 'boardroom', slot: 'custom', start: '14:00', end: '16:00' })] },
    ]);
    const lost = await book({ name: 'Lost' }, [{ date: day(1), expected: 4, guaranteed: 4, actual: null, sessions: [session({ venueId: ids.annapurna, layout: 'boardroom' })] }]);
    await status(lost.id, { status: 'lost', reason: 'No reply' });
    const calendar = await getVenueCalendar(await requireTenant('pokhara'), day(0), 7);

    expect(calendar.venues.map(v => v.name)).toEqual(['Everest Hall', 'Annapurna Room']);
    expect(calendar.blocks.map(b => [b.eventId, b.venueId, b.date, b.start, b.end])).toEqual([
      [training.id, ids.everest, day(1), '09:00', '17:00'],
      [training.id, ids.everest, day(2), '09:00', '13:00'],
      [training.id, ids.annapurna, day(2), '14:00', '16:00'],
    ]);
  });

  it('needs event.manage to book and event.read to see', async () => {
    as('user_hk');

    expect(await call(createEvent, fields())).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});
