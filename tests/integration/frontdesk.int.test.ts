import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, desc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIn, checkOut, updateRegistration, walkIn } from '@/features/frontdesk/actions';
import { getFrontDeskBoard } from '@/features/frontdesk/queries';
import { assignRoom, changeDeparture, createReservation, previewDeparture } from '@/features/reservations/actions';
import { auditLog, guest, organization, orgMember, property, propertyMember, ratePlan, ratePrice, rateRestriction, registration, reservation, reservationNight, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The front desk end to end (Unit 2.7): booked and assigned through the reservation actions, then checked
// in, walked in and checked out through the front desk actions, against one in-process database.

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

const registrationFields = { purposeOfVisit: 'Trekking', arrivedFrom: 'Kathmandu', nextDestination: 'Jomsom', cardSigned: true, idScanKeys: [] as string[], roomNotReady: null };

describe('front desk: check-in, walk-in, check-out (Unit 2.7)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', bar: '', asha: '' };
  const rooms: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const book = async (arrival: number, departure: number) => {
    const result = await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(arrival), departure: day(departure), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const stay = async (id: string) => (await db().select().from(reservation).where(eq(reservation.id, id)))[0]!;
  const assign = (reservationId: string, number: string) => call(assignRoom, { reservationId, roomId: rooms[number], from: null });
  const arrive = async (id: string, extra: object = {}) => call(checkIn, { reservationId: id, version: (await stay(id)).version, roomId: null, ...registrationFields, ...extra });
  const leave = async (id: string) => call(checkOut, { reservationId: id, version: (await stay(id)).version, settleWithBalance: false });
  const holds = async (reservationId: string) => (await db()
    .select({ number: room.number, start: roomAssignment.startDate, end: roomAssignment.endDate })
    .from(roomAssignment)
    .innerJoin(room, eq(room.id, roomAssignment.roomId))
    .where(and(eq(roomAssignment.reservationId, reservationId), isNull(roomAssignment.releasedAt)))
    .orderBy(asc(roomAssignment.startDate))).map(x => `${x.number} ${x.start}/${x.end}`);
  const sold = async () => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, ids.dlx)).orderBy(roomTypeInventory.stayDate)).slice(0, 5).map(r => r.sold);
  const nights = async (id: string) => (await db().select({ night: reservationNight.stayDate }).from(reservationNight).where(eq(reservationNight.reservationId, id)).orderBy(reservationNight.stayDate)).map(n => n.night);
  const hk = async (number: string) => (await db().select({ hk: room.hkStatus }).from(room).where(eq(room.id, rooms[number]!)))[0]!.hk;
  const setBusinessDate = (date: string) => db().update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_na'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
      ]);
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const created = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', hkStatus: 'dirty' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '102', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '103', hkStatus: 'inspected' },
      ]).returning({ id: room.id, number: room.number });
      for (const r of created) {
        rooms[r.number] = r.id;
      }
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 3 })));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', nationality: 'GB' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('checks in a confirmed arrival of today to its clean room and records the registration', async () => {
    const id = await book(0, 2);
    await assign(id, '102');

    expect(await arrive(id)).toMatchObject({ ok: true, data: { roomNumber: '102' } });

    const after = await stay(id);

    expect(after.status).toBe('checked_in');
    expect(after.checkedInAt).not.toBeNull();

    const [reg] = await db().select().from(registration).where(eq(registration.reservationId, id));

    expect(reg).toMatchObject({ guestIds: [ids.asha], purposeOfVisit: 'Trekking', arrivedFrom: 'Kathmandu', nextDestination: 'Jomsom', idScanKeys: [] });
    expect(reg!.signedAt).not.toBeNull();
    // Once in, it can't be checked in again
    expect(await arrive(id)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['checked_in'] } } });
  });

  it('follows the state machine: only today\'s confirmed arrivals check in, only guests in the house check out', async () => {
    const tomorrow = await book(1, 3);
    await assign(tomorrow, '102');

    expect(await arrive(tomorrow)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { arrival: ['not_yet'] } } });
    expect(await leave(tomorrow)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['confirmed'] } } });

    const today = await book(0, 1);

    expect(await arrive(today)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { roomId: ['required'] } } });
    // A room given at check-in is assigned for the whole stay
    expect(await arrive(today, { roomId: rooms['103'] })).toMatchObject({ ok: true, data: { roomNumber: '103' } });
    expect(await holds(today)).toEqual([`103 ${day(0)}/${day(1)}`]);
    expect((await leave(today)).ok).toBe(true);
    expect((await stay(today)).status).toBe('checked_out');
    expect(await leave(today)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['checked_out'] } } });

    // The arrival day passes without a check-in: too late (night audit's no-show, Unit 4.x)
    const late = await book(0, 2);
    await assign(late, '102');
    await setBusinessDate(day(1));

    expect(await arrive(late)).toMatchObject({ ok: false, error: { fieldErrors: { arrival: ['passed'] } } });
  });

  it('refuses a room that isn\'t ready unless someone who may set housekeeping status overrides it', async () => {
    const id = await book(0, 2);
    await assign(id, '101');

    expect(await arrive(id)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { roomId: ['not_ready'], hkStatus: ['dirty'] } } });
    // The front desk may not override; the front office manager may, with a reason
    expect(await arrive(id, { roomNotReady: { reason: 'Guest accepts, cleaning now' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { roomNotReady: ['forbidden'] } } });

    as('user_fom');

    expect((await arrive(id, { roomNotReady: { reason: 'Guest accepts, cleaning now' } })).ok).toBe(true);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.check_in'));

    expect(entry).toMatchObject({ reason: 'Guest accepts, cleaning now', after: { room: '101', roomNotReady: { hkStatus: 'dirty', outOfService: false } } });
  });

  it('keeps passport and visa off a check-in by someone who can\'t see them, and rejects ID scans from elsewhere', async () => {
    const id = await book(0, 2);
    await assign(id, '102');
    as('user_fom');

    expect(await arrive(id, { idScanKeys: ['org/org_other/property/x/id_scan/a.jpg'] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { idScanKeys: ['invalid'] } } });

    const key = `org/${ORG}/property/${ids.pokhara}/id_scan/${crypto.randomUUID()}.jpg`;

    expect((await arrive(id, { passportNo: 'N1234567', visaNo: 'V-998', idScanKeys: [key] })).ok).toBe(true);

    const [g] = await db().select({ passportNo: guest.passportNo, visaNo: guest.visaNo }).from(guest).where(eq(guest.id, ids.asha));

    expect(g).toEqual({ passportNo: 'N1234567', visaNo: 'V-998' });

    const entries = await db().select({ action: auditLog.action, after: auditLog.after }).from(auditLog).where(eq(auditLog.entityId, ids.asha));

    // The audit names the fields, never the numbers
    expect(entries).toEqual([{ action: 'guest.update', after: { piiFields: ['passportNo', 'visaNo'] } }]);
  });

  it('completes a registration after check-in: the details, a card signed later and more ID scans, never unsigned', async () => {
    const id = await book(0, 2);
    await assign(id, '102');
    const first = `org/${ORG}/property/${ids.pokhara}/id_scan/${crypto.randomUUID()}.jpg`;
    await arrive(id, { cardSigned: false, purposeOfVisit: '', arrivedFrom: '', idScanKeys: [first] });
    const scan = () => `org/${ORG}/property/${ids.pokhara}/id_scan/${crypto.randomUUID()}.jpg`;
    const complete = (extra: object = {}) => call(updateRegistration, { reservationId: id, purposeOfVisit: 'Trekking', arrivedFrom: 'Pokhara airport', nextDestination: 'Jomsom', cardSigned: true, addIdScanKeys: [], ...extra });
    const reg = async () => (await db().select().from(registration).where(eq(registration.reservationId, id)))[0]!;

    expect((await reg()).signedAt).toBeNull();

    const added = scan();

    expect(await complete({ addIdScanKeys: [added] })).toMatchObject({ ok: true, data: { signed: true, idScans: 2 } });

    const signed = await reg();

    expect(signed).toMatchObject({ purposeOfVisit: 'Trekking', arrivedFrom: 'Pokhara airport', nextDestination: 'Jomsom', idScanKeys: [first, added] });
    expect(signed.signedAt).not.toBeNull();

    // A signature stays: unticking or saving again keeps its time; an empty field clears
    expect((await complete({ cardSigned: false, nextDestination: '' })).ok).toBe(true);
    expect(await reg()).toMatchObject({ signedAt: signed.signedAt, nextDestination: null });

    const [entry] = await db().select({ before: auditLog.before, after: auditLog.after }).from(auditLog).where(and(eq(auditLog.action, 'frontdesk.update_registration'), eq(auditLog.entityId, id))).orderBy(asc(auditLog.at)).limit(1);

    expect(entry).toMatchObject({ before: { purposeOfVisit: null, cardSigned: false, idScans: 1 }, after: { purposeOfVisit: 'Trekking', cardSigned: true, idScans: 2 } });

    // At most four scans, only this property's, and still after check-out
    expect(await complete({ addIdScanKeys: [scan(), scan(), scan()] })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { addIdScanKeys: ['too_many', '2'] } } });
    expect(await complete({ addIdScanKeys: ['org/org_other/property/x/id_scan/a.jpg'] })).toMatchObject({ ok: false, error: { fieldErrors: { addIdScanKeys: ['invalid'] } } });

    await setBusinessDate(day(2));
    await leave(id);

    expect((await complete({ purposeOfVisit: 'Business' })).ok).toBe(true);
  });

  it('completes only a registration that exists, and only for someone who checks guests in', async () => {
    const id = await book(0, 2);

    expect(await call(updateRegistration, { reservationId: id, purposeOfVisit: null, arrivedFrom: null, nextDestination: null, cardSigned: true, addIdScanKeys: [] })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_hk', clerkRole: 'org:member', clerkMembershipId: 'm_user_hk', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.pokhara, userId: 'user_hk', role: 'hk_supervisor', grantedBy: 'x' });
    });
    as('user_hk');

    expect(await call(updateRegistration, { reservationId: id, purposeOfVisit: null, arrivedFrom: null, nextDestination: null, cardSigned: true, addIdScanKeys: [] })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('walks a guest in: books from today and checks in to the room in one go, or does neither', async () => {
    const walk = (roomNumber: string, departure = day(2)) => call(walkIn, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, departure, adults: 1, children: 0, roomId: rooms[roomNumber], ...registrationFields });

    expect(await walk('102', day(0))).toMatchObject({ ok: false, error: { fieldErrors: { departure: ['past'] } } });
    // A dirty room refuses the check-in, so the booking is rolled back with it
    expect(await walk('101')).toMatchObject({ ok: false, error: { fieldErrors: { roomId: ['not_ready'] } } });
    expect(await db().select().from(reservation)).toEqual([]);
    expect(await sold()).toEqual([0, 0, 0, 0, 0]);

    const result = await walk('103');

    expect(result).toMatchObject({ ok: true, data: { confirmationNo: 'POK-100001', roomNumber: '103' } });

    const created = await stay(result.data.id);

    expect(created).toMatchObject({ source: 'walk_in', status: 'checked_in', arrival: day(0), departure: day(2), guarantee: 'none' });
    expect(await sold()).toEqual([1, 1, 0, 0, 0]);
    expect(await holds(created.id)).toEqual([`103 ${day(0)}/${day(2)}`]);
  });

  it('checks out on the departure day and leaves the room dirty', async () => {
    const id = await book(0, 2);
    await assign(id, '103');
    await arrive(id);
    await setBusinessDate(day(2));

    expect(await leave(id)).toMatchObject({ ok: true, data: { early: false, departure: day(2) } });
    expect(await hk('103')).toBe('dirty');
    expect(await holds(id)).toEqual([`103 ${day(0)}/${day(2)}`]);
    expect((await stay(id)).checkedOutAt).not.toBeNull();
  });

  it('checks out early: the later nights go back to inventory with their prices and room', async () => {
    const id = await book(0, 4);
    await assign(id, '103');
    await arrive(id);
    await setBusinessDate(day(1));
    // The night auditor checks guests out too
    as('user_na');

    expect(await leave(id)).toMatchObject({ ok: true, data: { early: true, departure: day(1) } });
    expect((await stay(id)).departure).toBe(day(1));
    expect(await sold()).toEqual([1, 0, 0, 0, 0]);
    expect(await nights(id)).toEqual([day(0)]);
    expect(await holds(id)).toEqual([`103 ${day(0)}/${day(1)}`]);
    expect(await hk('103')).toBe('dirty');
  });

  it('keeps the first night of a guest who leaves on the arrival day', async () => {
    const id = await book(0, 3);
    await assign(id, '102');
    await arrive(id);

    expect(await leave(id)).toMatchObject({ ok: true, data: { early: true, departure: day(1) } });
    expect(await nights(id)).toEqual([day(0)]);
    expect(await sold()).toEqual([1, 0, 0, 0, 0]);
  });

  it('moves the departure of a guest in the house, keeping their room, and refuses a room that is taken', async () => {
    const id = await book(0, 2);
    await assign(id, '102');
    await arrive(id);
    const move = async (departure: string) => call(changeDeparture, { id, version: (await stay(id)).version, departure });

    expect(await move(day(0))).toMatchObject({ ok: false, error: { fieldErrors: { departure: ['past'] } } });
    // Late check-out over two more nights, at the plan's price
    expect(await move(day(4))).toMatchObject({ ok: true, data: { changed: true } });
    expect(await nights(id)).toEqual([day(0), day(1), day(2), day(3)]);
    expect(await sold()).toEqual([1, 1, 1, 1, 0]);
    expect(await holds(id)).toEqual([`102 ${day(0)}/${day(4)}`]);
    // Leaving a night early instead
    expect((await move(day(3))).ok).toBe(true);
    expect(await nights(id)).toEqual([day(0), day(1), day(2)]);
    expect(await sold()).toEqual([1, 1, 1, 0, 0]);
    expect(await holds(id)).toEqual([`102 ${day(0)}/${day(3)}`]);

    // Room 102 is promised to someone else from day 3: no extension into it
    const next = await book(3, 5);
    await assign(next, '102');

    expect(await move(day(5))).toMatchObject({ ok: false, error: { code: 'ROOM_CONFLICT', fieldErrors: { holders: ['POK-100002'] } } });
    expect((await stay(id)).departure).toBe(day(3));
  });

  it('reviews an extension\'s prices and keeps the current rate on request, with the override and a reason', async () => {
    const id = await book(0, 2);
    await assign(id, '102');
    await arrive(id);
    // The plan costs more on day 2 and has no price on day 3; day 4 is on stop-sell
    await db().update(ratePrice).set({ amountMinor: 6_500_00n }).where(and(eq(ratePrice.ratePlanId, ids.bar), eq(ratePrice.stayDate, day(2))));
    await db().delete(ratePrice).where(and(eq(ratePrice.ratePlanId, ids.bar), eq(ratePrice.stayDate, day(3))));
    await db().insert(rateRestriction).values({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: day(4), stopSell: true });
    const version = async () => (await stay(id)).version;
    const review = async (departure: string) => previewDeparture('pokhara', { id, version: await version(), departure });
    const move = async (departure: string, keepRate: object | null = null) => call(changeDeparture, { id, version: await version(), departure, keepRate });
    const priced = async () => (await db().select({ night: reservationNight.stayDate, amount: reservationNight.amountMinor, quoted: reservationNight.quotedMinor }).from(reservationNight).where(eq(reservationNight.reservationId, id)).orderBy(reservationNight.stayDate)).map(n => `${n.night} ${n.amount}/${n.quoted}`);

    // The review: the plan's price beside the current rate (the last night's), and the night it can't price
    expect(await review(day(4))).toEqual({
      ok: true,
      direction: 'later',
      current: '5000.00',
      nights: [{ night: day(2), amount: '6500.00' }, { night: day(3), amount: null }],
      totalBefore: '10000.00',
      totalAfter: null,
      totalKept: '20000.00',
      unpriced: [day(3)],
    });
    expect(await review(day(5))).toMatchObject({ ok: false, code: 'CONFLICT', fieldErrors: { reasons: ['stop_sell'], nights: [day(4)] } });
    expect(await review(day(1))).toMatchObject({ ok: true, direction: 'earlier', nights: [{ night: day(1), amount: '5000.00' }], totalAfter: '5000.00' });

    // Without a price for day 3 the plan can't sell it; keeping the rate needs reservation.override_rate
    expect(await move(day(4))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { reasons: ['no_price'], nights: [day(3)] } } });
    expect(await move(day(4), { reason: 'Same rate as booked' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { keepRate: ['forbidden'] } } });
    // At the plan's price, where it has one
    expect((await move(day(3))).ok).toBe(true);
    expect(await priced()).toEqual([`${day(0)} 500000/500000`, `${day(1)} 500000/500000`, `${day(2)} 650000/650000`]);

    // A front office manager keeps the current rate for the next night, the plan's price kept as the quote
    as('user_fom');

    expect((await move(day(2))).ok).toBe(true);
    expect(await move(day(4), { reason: 'Same rate as booked' })).toMatchObject({ ok: true, data: { changed: true } });
    expect(await priced()).toEqual([`${day(0)} 500000/500000`, `${day(1)} 500000/500000`, `${day(2)} 500000/650000`, `${day(3)} 500000/500000`]);
    expect(await sold()).toEqual([1, 1, 1, 1, 0]);
    expect((await stay(id)).rateOverrideReason).toBe('Same rate as booked');

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'reservation.change_departure')).orderBy(desc(auditLog.at)).limit(1);

    expect(entry).toMatchObject({ reason: 'Same rate as booked', after: { departure: day(4), total: '20000.00', keptRate: '5000.00' } });

    // Stop-sell still closes the night, whatever the price
    expect(await move(day(5), { reason: 'Same rate as booked' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { reasons: ['stop_sell'] } } });
  });

  it('shows the day on the front-desk board: arrivals, departures, guests in the house and rooms (Unit 2.8)', async () => {
    // Walk-ins of yesterday: one leaving today (in 103), a stayover (in 102), today's arrival without a room,
    // today's arrival already in (101, override), and tomorrow's arrival (not on the board)
    as('user_fom');
    const leaving = await call(walkIn, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, departure: day(1), adults: 1, children: 0, roomId: rooms['103'], ...registrationFields }).then(x => x.data.id as string);
    const staying = await call(walkIn, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, departure: day(4), adults: 1, children: 0, roomId: rooms['102'], ...registrationFields }).then(x => x.data.id as string);
    await setBusinessDate(day(1));
    const waiting = await book(1, 3);
    const arrived = await book(1, 2);
    await arrive(arrived, { roomId: rooms['101'], roomNotReady: { reason: 'Guest accepts' } });
    await book(2, 3);
    // Rooms 102 and 103 are dirty from the night: still occupied until their guests leave
    await db().update(room).set({ hkStatus: 'dirty' }).where(eq(room.id, rooms['102']!));

    const board = await getFrontDeskBoard(await requireTenant('pokhara'));

    expect(board.arrivals.map(s => [s.confirmationNo, s.status, s.room?.number ?? null])).toEqual([
      ['POK-100004', 'checked_in', '101'],
      ['POK-100003', 'confirmed', null],
    ]);
    expect(board.arrivals.find(s => s.id === waiting)?.guest).toMatchObject({ name: 'Asha', nationality: 'GB' });
    expect(board.departures.map(s => [s.id, s.room?.number])).toEqual([[leaving, '103']]);
    expect(board.inHouse.map(s => s.room?.number)).toEqual(['101', '102']);
    expect(board.inHouse.map(s => s.id)).toEqual([arrived, staying]);
    expect(board.rooms).toEqual({
      total: 3,
      hk: { clean: { vacant: 0, occupied: 0 }, inspected: { vacant: 0, occupied: 1 }, dirty: { vacant: 0, occupied: 2 }, pickup: { vacant: 0, occupied: 0 } },
      outOfOrder: 0,
      outOfService: 0,
    });

    // The leaving guest checks out: still on the board as departed, and the room is now vacant and dirty
    await leave(leaving);
    const after = await getFrontDeskBoard(await requireTenant('pokhara'));

    expect(after.departures.map(s => s.status)).toEqual(['checked_out']);
    expect(after.rooms.hk.dirty).toEqual({ vacant: 1, occupied: 2 });
  });
});
