import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { assignTasks, autoSplitTasks, finishTask, generateTasks, reportIssue, skipTask, startTask } from '@/features/housekeeping/actions';
import { getMyTasks, getRoomStatusBoard } from '@/features/housekeeping/queries';
import { setHkStatus } from '@/features/inventory/actions';
import { assignRoom, createReservation } from '@/features/reservations/actions';
import { auditLog, guest, hkTask, organization, orgMember, property, propertyMember, ratePlan, ratePrice, reservation, room, roomStatusLog, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Housekeeping tasks end to end (Unit 3.2): generated from the stays, split between attendants, worked
// on the attendant's phone, and left by check-out, against one in-process database.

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

describe('housekeeping tasks (Unit 3.2)', () => {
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
  const hk = async (number: string) => (await db().select({ hk: room.hkStatus }).from(room).where(eq(room.id, rooms[number]!)))[0]!.hk;
  const setBusinessDate = (date: string) => db().update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_na', 'user_hks', 'user_hka', 'user_hka2'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hks', role: 'hk_supervisor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka', role: 'hk_attendant', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka2', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      const [type] = await tx.insert(roomType).values({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.dlx = type!.id;
      const created = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', floor: '1', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '102', floor: '1', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '103', floor: '1', hkStatus: 'inspected' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '104', floor: '2', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '105', floor: '2', hkStatus: 'clean' },
      ]).returning({ id: room.id, number: room.number });
      for (const r of created) {
        rooms[r.number] = r.id;
      }
      await tx.insert(roomTypeInventory).values(Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, stayDate: day(i), physical: 5 })));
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

  // The day (business date day(1)): 101 and 105 are departures, 102 and 104 stayovers, 103 an arrival
  const stays: Record<string, string> = {};
  const setUpDay = async () => {
    as('user_fom');
    for (const [number, nights] of [['101', 1], ['102', 3], ['104', 2], ['105', 1]] as const) {
      stays[number] = await book(0, nights);
      await assign(stays[number], number);

      expect((await arrive(stays[number])).ok).toBe(true);
    }
    await setBusinessDate(day(1));
    stays['103'] = await book(1, 2);
    await assign(stays['103'], '103');
  };
  const tasks = async () => (await db()
    .select({ id: hkTask.id, number: room.number, type: hkTask.type, status: hkTask.status, assignedTo: hkTask.assignedTo })
    .from(hkTask)
    .innerJoin(room, eq(room.id, hkTask.roomId))
    .orderBy(asc(room.number), asc(hkTask.type)));
  const task = async (number: string, type: string) => (await tasks()).find(t => t.number === number && t.type === type)!.id;

  it('generates the day\'s tasks from the stays, once', async () => {
    await setUpDay();
    as('user_hks');

    expect(await call(generateTasks, { date: day(1) })).toMatchObject({ ok: true, data: { created: 5, departure: 2, stayover: 2, inspection: 1 } });
    expect((await tasks()).map(t => `${t.number} ${t.type}`)).toEqual(['101 departure', '102 stayover', '103 inspection', '104 stayover', '105 departure']);
    // Running it again adds nothing; only the business date can be generated
    expect(await call(generateTasks, { date: day(1) })).toMatchObject({ ok: true, data: { created: 0 } });
    expect(await call(generateTasks, { date: day(2) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { date: ['not_today'] } } });

    // Front desk can't
    as('user_fd');

    expect(await call(generateTasks, { date: day(1) })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('leaves a departure task at check-out, which generation then keeps', async () => {
    await setUpDay();
    as('user_fom');

    expect((await leave(stays['105']!)).ok).toBe(true);

    expect((await tasks()).map(t => `${t.number} ${t.type}`)).toEqual(['105 departure']);

    as('user_hks');

    expect(await call(generateTasks, { date: day(1) })).toMatchObject({ ok: true, data: { created: 4, departure: 1 } });
    expect(await tasks()).toHaveLength(5);
  });

  it('splits the cleaning between attendants in balanced runs of neighbouring rooms', async () => {
    await setUpDay();
    as('user_hks');
    await call(generateTasks, { date: day(1) });

    expect(await call(autoSplitTasks, { date: day(1), userIds: ['user_hka', 'user_hka2'] })).toMatchObject({
      ok: true,
      data: { split: [{ userId: 'user_hka', tasks: 2, weight: 3 }, { userId: 'user_hka2', tasks: 2, weight: 3 }] },
    });
    expect((await tasks()).map(t => [t.number, t.assignedTo])).toEqual([
      ['101', 'user_hka'],
      ['102', 'user_hka'],
      ['103', null],
      ['104', 'user_hka2'],
      ['105', 'user_hka2'],
    ]);
    // Tasks go to housekeeping staff only; the inspection to the supervisor by hand
    expect(await call(autoSplitTasks, { date: day(1), userIds: ['user_fd'] })).toMatchObject({ ok: false, error: { fieldErrors: { userIds: ['not_housekeeping'] } } });
    expect(await call(assignTasks, { taskIds: [await task('103', 'inspection')], userId: 'user_fd' })).toMatchObject({ ok: false, error: { fieldErrors: { userId: ['not_housekeeping'] } } });
    expect((await call(assignTasks, { taskIds: [await task('103', 'inspection')], userId: 'user_hks' })).ok).toBe(true);
  });

  it('lets an attendant see and work only their own tasks; a departure waits for the guest to leave', async () => {
    await setUpDay();
    as('user_hks');
    await call(generateTasks, { date: day(1) });
    await call(autoSplitTasks, { date: day(1), userIds: ['user_hka', 'user_hka2'] });
    as('user_hka');

    const mine = await getMyTasks(await requireTenant('pokhara'));

    expect(mine.map(t => [t.roomNumber, t.type, t.guestIn])).toEqual([['101', 'departure', true], ['102', 'stayover', false]]);
    expect(await call(startTask, { taskId: await task('104', 'stayover') })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { taskId: ['not_own'] } } });
    expect((await call(startTask, { taskId: await task('101', 'departure') })).ok).toBe(true);
    expect(await call(finishTask, { taskId: await task('101', 'departure') })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { guest: ['in'] } } });

    as('user_fom');
    await leave(stays['101']!);
    as('user_hka');

    expect(await call(finishTask, { taskId: await task('101', 'departure') })).toMatchObject({ ok: true, data: { roomStatus: 'clean' } });
    expect(await hk('101')).toBe('clean');
    expect((await db().select({ to: roomStatusLog.to, by: roomStatusLog.by, source: roomStatusLog.source }).from(roomStatusLog).where(eq(roomStatusLog.roomId, rooms['101']!)).orderBy(asc(roomStatusLog.at), asc(roomStatusLog.id)))).toEqual([
      { to: 'dirty', by: 'user_fom', source: 'check_out' },
      { to: 'clean', by: 'user_hka', source: 'hk_task' },
    ]);
    // A stayover can be done in one tap, without starting it first
    expect((await call(finishTask, { taskId: await task('102', 'stayover') })).ok).toBe(true);
    expect((await tasks()).filter(t => t.assignedTo === 'user_hka').map(t => t.status)).toEqual(['done', 'done']);
    expect(await call(finishTask, { taskId: await task('102', 'stayover') })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['done'] } } });
  });

  it('keeps inspections with supervisors, who inspect only a clean room', async () => {
    await setUpDay();
    as('user_hks');
    await call(generateTasks, { date: day(1) });
    const inspection = await task('103', 'inspection');
    await call(assignTasks, { taskIds: [inspection], userId: 'user_hka' });
    as('user_hka');

    expect(await call(finishTask, { taskId: inspection })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { taskId: ['inspect'] } } });

    as('user_hks');
    await db().update(room).set({ hkStatus: 'dirty' }).where(eq(room.id, rooms['103']!));

    expect(await call(finishTask, { taskId: inspection })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { hkStatus: ['dirty'] } } });

    await db().update(room).set({ hkStatus: 'clean' }).where(eq(room.id, rooms['103']!));

    expect(await call(finishTask, { taskId: inspection })).toMatchObject({ ok: true, data: { roomStatus: 'inspected' } });
  });

  it('records an attendant\'s issue and a supervisor\'s skip, and shows each room\'s attendant on the board', async () => {
    await setUpDay();
    as('user_hks');
    await call(generateTasks, { date: day(1) });
    await call(autoSplitTasks, { date: day(1), userIds: ['user_hka', 'user_hka2'] });
    as('user_hka');

    expect((await call(reportIssue, { taskId: await task('102', 'stayover'), issue: 'Shower drains slowly' })).ok).toBe(true);

    as('user_hks');

    expect((await call(skipTask, { taskId: await task('104', 'stayover'), reason: 'Do not disturb' })).ok).toBe(true);

    as('user_hka2');

    expect(await call(startTask, { taskId: await task('104', 'stayover') })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['skipped'] } } });

    const [row] = await db().select({ issue: hkTask.issue, notes: hkTask.notes }).from(hkTask).where(and(eq(hkTask.roomId, rooms['102']!)));

    expect(row).toEqual({ issue: 'Shower drains slowly', notes: null });

    as('user_hks');
    const board = await getRoomStatusBoard(await requireTenant('pokhara'));

    expect(board.map(r => [r.number, r.attendant])).toEqual([['101', 'user_hka'], ['102', 'user_hka'], ['103', null], ['104', 'user_hka2'], ['105', 'user_hka2']]);
  });

  it('closes the day\'s tasks a Room board move makes moot, but not a departure clean while the guest is in', async () => {
    await setUpDay();
    as('user_hks');
    await call(generateTasks, { date: day(1) });
    const board = async (number: string, from: string, to: string) => call(setHkStatus, { roomId: rooms[number], from, to });
    const state = async () => Object.fromEntries((await db()
      .select({ number: room.number, type: hkTask.type, status: hkTask.status, onBoard: hkTask.finishedOnBoard, by: hkTask.finishedBy })
      .from(hkTask)
      .innerJoin(room, eq(room.id, hkTask.roomId))).map(t => [`${t.number} ${t.type}`, `${t.status}${t.onBoard ? ' on board' : ''}${t.by ? ` by ${t.by}` : ''}`]));

    // 101's guest leaves; the supervisor marks the room clean on the board: its departure clean is done
    as('user_fom');

    expect((await leave(stays['101']!)).ok).toBe(true);

    as('user_hks');

    expect(await board('101', 'dirty', 'clean')).toMatchObject({ ok: true, data: { hkStatus: 'clean', tasksClosed: 1 } });

    // 105's guest is still in: inspecting the room leaves its departure clean open, for after check-out
    expect(await board('105', 'clean', 'inspected')).toMatchObject({ ok: true, data: { tasksClosed: 0 } });

    // A stayover serviced: clean closes it. Dirty closes nothing
    expect(await board('102', 'clean', 'dirty')).toMatchObject({ ok: true, data: { tasksClosed: 0 } });
    expect(await board('102', 'dirty', 'clean')).toMatchObject({ ok: true, data: { tasksClosed: 1 } });

    // The arrival's inspection closes only on inspected
    await board('103', 'inspected', 'dirty');

    expect(await board('103', 'dirty', 'clean')).toMatchObject({ ok: true, data: { tasksClosed: 0 } });
    expect(await board('103', 'clean', 'inspected')).toMatchObject({ ok: true, data: { tasksClosed: 1 } });

    expect(await state()).toEqual({
      '101 departure': 'done on board by user_hks',
      '102 stayover': 'done on board by user_hks',
      '103 inspection': 'done on board by user_hks',
      '104 stayover': 'pending',
      '105 departure': 'pending',
    });

    // Worked as a task, it records who finished it, not the board
    await call(assignTasks, { taskIds: [await task('104', 'stayover')], userId: 'user_hka' });
    as('user_hka');

    expect((await call(finishTask, { taskId: await task('104', 'stayover') })).ok).toBe(true);
    expect((await state())['104 stayover']).toBe('done by user_hka');

    const mine = await getMyTasks(await requireTenant('pokhara'));

    expect(mine.map(t => [t.roomNumber, t.finishedOnBoard])).toEqual([['104', false]]);

    const entries = await db().select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'hk_task.done'));

    expect(entries.filter(e => (e.after as { onBoard?: boolean }).onBoard)).toHaveLength(3);
  });
});
