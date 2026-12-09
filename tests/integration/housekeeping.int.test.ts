import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { getRoomStatusBoard } from '@/features/housekeeping/queries';
import { setHkStatus } from '@/features/inventory/actions';
import { assignRoom, createReservation, createRoomBlock } from '@/features/reservations/actions';
import { auditLog, guest, organization, orgMember, property, propertyMember, ratePlan, ratePrice, reservation, room, roomStatusLog, roomType, roomTypeInventory } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// Housekeeping end to end (Unit 3.1): the status machine through its action, its log, check-out's dirty
// room, and the status board read against stays and blocks, on one in-process database.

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

describe('housekeeping: room status machine and board (Unit 3.1)', () => {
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
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_na', 'user_hks', 'user_hka'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_na', role: 'night_auditor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hks', role: 'hk_supervisor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hka', role: 'hk_attendant', grantedBy: 'x' },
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

  const move = (number: string, from: string, to: string) => call(setHkStatus, { roomId: rooms[number], from, to });
  const log = async (number: string) => (await db()
    .select({ from: roomStatusLog.from, to: roomStatusLog.to, by: roomStatusLog.by, source: roomStatusLog.source })
    .from(roomStatusLog)
    .where(eq(roomStatusLog.roomId, rooms[number]!))
    .orderBy(asc(roomStatusLog.at), asc(roomStatusLog.id)));

  it('moves a room through the machine and logs each change', async () => {
    as('user_hks');

    // 101 starts dirty: cleaning starts (pick-up), finishes, then the supervisor inspects
    expect(await move('101', 'dirty', 'pickup')).toMatchObject({ ok: true, data: { hkStatus: 'pickup' } });
    expect((await move('101', 'pickup', 'clean')).ok).toBe(true);
    expect((await move('101', 'clean', 'inspected')).ok).toBe(true);
    expect(await hk('101')).toBe('inspected');
    expect(await log('101')).toEqual([
      { from: 'dirty', to: 'pickup', by: 'user_hks', source: null },
      { from: 'pickup', to: 'clean', by: 'user_hks', source: null },
      { from: 'clean', to: 'inspected', by: 'user_hks', source: null },
    ]);

    const [entry] = await db().select({ before: auditLog.before, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'room.set_hk_status')).limit(1);

    expect(entry).toEqual({ before: { hkStatus: 'dirty' }, after: { hkStatus: 'pickup' } });
  });

  it('refuses moves the machine doesn\'t allow, and moves from a status the room has left', async () => {
    as('user_hks');

    // Inspection follows cleaning; an inspected room can only be found dirty
    expect(await move('101', 'dirty', 'inspected')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { to: ['transition'] } } });
    expect(await move('103', 'inspected', 'clean')).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    // Someone else cleaned 101 first
    expect((await move('101', 'dirty', 'clean')).ok).toBe(true);
    expect(await move('101', 'dirty', 'pickup')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { hkStatus: ['clean'] } } });
    expect(await log('101')).toHaveLength(1);
  });

  it('lets only staff with hk.update_status change a status, and never an attendant inspect', async () => {
    as('user_fd');

    expect(await move('101', 'dirty', 'clean')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    // Attendants work their own rooms, which arrive with tasks (Unit 3.2)
    as('user_hka');

    expect(await move('102', 'clean', 'inspected')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { to: ['inspect'] } } });
    expect(await move('101', 'dirty', 'clean')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { roomId: ['not_own'] } } });

    // A front office manager may
    as('user_fom');

    expect((await move('102', 'clean', 'inspected')).ok).toBe(true);
    expect(await hk('101')).toBe('dirty');
  });

  it('logs the dirty room a check-out leaves', async () => {
    as('user_fom');
    const id = await book(0, 2);
    await assign(id, '103');

    expect((await arrive(id)).ok).toBe(true);
    expect((await leave(id)).ok).toBe(true);

    expect(await hk('103')).toBe('dirty');
    expect(await log('103')).toEqual([{ from: 'inspected', to: 'dirty', by: 'user_fom', source: 'check_out' }]);
  });

  it('shows every room\'s status, occupancy, arrival and block on the board', async () => {
    as('user_fom');
    // 103 holds a guest in the house leaving today; 102 a guest staying on; 101 today's arrival (not yet in)
    const leaving = await book(0, 1);
    await assign(leaving, '103');
    await arrive(leaving);
    const staying = await book(0, 3);
    await assign(staying, '102');
    await arrive(staying);
    await setBusinessDate(day(1));
    const arriving = await book(1, 2);
    await assign(arriving, '101');
    const blocked = await call(createRoomBlock, { roomId: rooms['101'], type: 'out_of_service', from: day(1), to: day(2), reason: 'Leaking tap' });

    expect(blocked).toMatchObject({ ok: true });

    const board = await getRoomStatusBoard(await requireTenant('pokhara'));

    expect(board.map(r => [r.number, r.hkStatus, r.occupancy, r.arrival, r.block])).toEqual([
      ['101', 'dirty', 'vacant', true, { type: 'out_of_service', reason: 'Leaking tap' }],
      ['102', 'clean', 'occupied', false, null],
      ['103', 'inspected', 'due_out', false, null],
    ]);
  });
});
