import type { TestDb } from '@tests/support/db';
import type { TapeBar } from './tape';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { guest, organization, orgMember, property, propertyMember, ratePlan, ratePrice, room, roomType, roomTypeInventory } from '@/models/Schema';
import { translatePgError } from '@/server/errors';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { assignRoom, autoAssignRooms, cancelReservation, createReservation, createRoomBlock, modifyReservation, removeRoomBlock, unassignRoom } from './actions';
import { getTapeChart } from './queries';
import { reservation, roomAssignment } from './schema';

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

describe('room assignment and blocks (Unit 2.4)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', dlx: '', ste: '', bar: '', asha: '' };
  const rooms: Record<string, string> = {};
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const book = async (arrival: number, departure: number, roomTypeId = ids.dlx) => {
    const result = await call(createReservation, { guestId: ids.asha, roomTypeId, ratePlanId: ids.bar, arrival: day(arrival), departure: day(departure), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });

    expect(result.ok).toBe(true);

    return result.data.id as string;
  };
  const assign = (reservationId: string, number: string, from: number | null = null) => call(assignRoom, { reservationId, roomId: rooms[number], from: from === null ? null : day(from) });
  /** A reservation's active holds as `room start/end`. */
  const holds = async (reservationId: string) => (await db()
    .select({ number: room.number, start: roomAssignment.startDate, end: roomAssignment.endDate })
    .from(roomAssignment)
    .innerJoin(room, eq(room.id, roomAssignment.roomId))
    .where(and(eq(roomAssignment.reservationId, reservationId), isNull(roomAssignment.releasedAt)))
    .orderBy(asc(roomAssignment.startDate))).map(x => `${x.number} ${x.start}/${x.end}`);
  const ooo = async () => (await db().select({ ooo: roomTypeInventory.outOfOrder }).from(roomTypeInventory).where(eq(roomTypeInventory.roomTypeId, ids.dlx)).orderBy(roomTypeInventory.stayDate)).slice(0, 6).map(r => r.ooo);
  const setBusinessDate = (date: string) => db().update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara));
  const version = async (id: string) => (await db().select({ v: reservation.version }).from(reservation).where(eq(reservation.id, id)))[0]!.v;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_hks', 'user_fom'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_hks', role: 'hk_supervisor', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
      ]);
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
        { orgId: ORG, propertyId: ids.pokhara, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(t => t.code === 'DLX')!.id;
      ids.ste = types.find(t => t.code === 'STE')!.id;
      const created = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '101', hkStatus: 'dirty' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '102', hkStatus: 'clean' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.dlx, number: '103', hkStatus: 'inspected' },
        { orgId: ORG, propertyId: ids.pokhara, roomTypeId: ids.ste, number: '201' },
      ]).returning({ id: room.id, number: room.number });
      for (const r of created) {
        rooms[r.number] = r.id;
      }
      await tx.insert(roomTypeInventory).values(types.flatMap(t => Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: t.id, stayDate: day(i), physical: t.code === 'DLX' ? 3 : 1 }))));
      const [plan] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.pokhara, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } }).returning({ id: ratePlan.id });
      ids.bar = plan!.id;
      await tx.insert(ratePrice).values(types.flatMap(t => Array.from({ length: 10 }, (_, i) => ({ orgId: ORG, propertyId: ids.pokhara, ratePlanId: ids.bar, roomTypeId: t.id, stayDate: day(i), amountMinor: 5_000_00n }))));
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('assigns a room, rejects an overlap with ROOM_CONFLICT, and allows a stay starting on the departure day', async () => {
    const a = await book(1, 3);
    const b = await book(2, 4);
    const c = await book(3, 5);

    expect(await assign(a, '101')).toMatchObject({ ok: true, data: { changed: true, version: 2 } });
    expect(await assign(b, '101')).toMatchObject({ ok: false, error: { code: 'ROOM_CONFLICT', fieldErrors: { roomId: ['occupied'], holders: ['POK-100001'] } } });
    // [) bounds: c arrives the morning a leaves
    expect((await assign(c, '101')).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(1)}/${day(3)}`]);
    expect(await holds(c)).toEqual([`101 ${day(3)}/${day(5)}`]);
    // Same room again changes nothing; another type's room is refused
    expect(await assign(a, '101')).toMatchObject({ ok: true, data: { changed: false } });
    expect(await assign(b, '201')).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { roomId: ['wrong_type'] } } });
  });

  it('moves mid-stay by splitting the assignment, keeping past nights in their room', async () => {
    const a = await book(0, 4);
    await assign(a, '101');
    await setBusinessDate(day(2));

    expect(await assign(a, '102', 1)).toMatchObject({ ok: false, error: { fieldErrors: { from: ['outside_stay'] } } });
    expect((await assign(a, '102')).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(0)}/${day(2)}`, `102 ${day(2)}/${day(4)}`]);

    expect((await assign(a, '103', 3)).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(0)}/${day(2)}`, `102 ${day(2)}/${day(3)}`, `103 ${day(3)}/${day(4)}`]);

    // Moving back into the room of the night before joins the pieces
    expect((await assign(a, '102', 3)).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(0)}/${day(2)}`, `102 ${day(2)}/${day(4)}`]);

    expect((await call(unassignRoom, { reservationId: a, from: null })).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(0)}/${day(2)}`]);
    // Every replaced row is kept, released
    expect((await db().select().from(roomAssignment).where(eq(roomAssignment.reservationId, a))).length).toBeGreaterThan(4);
  });

  it('keeps rooms with the stay when it is modified or cancelled', async () => {
    const a = await book(1, 3);
    const b = await book(4, 6);
    await assign(a, '101');
    await assign(b, '101');
    const edit = async (change: object) => {
      const r = (await db().select().from(reservation).where(eq(reservation.id, a)))[0]!;
      return call(modifyReservation, { id: a, version: r.version, roomTypeId: r.roomTypeId, ratePlanId: r.ratePlanId, arrival: r.arrival, departure: r.departure, adults: 2, children: 0, guarantee: 'none', specialRequests: '', override: null, ...change });
    };

    // Grows into a free night: same room. Grows into b's night: that night is left unassigned
    expect((await edit({ departure: day(4) })).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(1)}/${day(4)}`]);
    expect((await edit({ departure: day(5) })).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(1)}/${day(4)}`]);
    expect((await edit({ arrival: day(2) })).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(2)}/${day(4)}`]);
    expect((await edit({ arrival: day(0) })).ok).toBe(true);
    expect(await holds(a)).toEqual([`101 ${day(0)}/${day(4)}`]);
    // Another room type gives the room up
    expect((await edit({ roomTypeId: ids.ste, arrival: day(0), departure: day(2) })).ok).toBe(true);
    expect(await holds(a)).toEqual([]);

    expect((await call(cancelReservation, { id: b, version: await version(b), reason: 'Plans changed', waiveFee: false })).ok).toBe(true);
    expect(await holds(b)).toEqual([]);
  });

  it('blocks a room out of order: inventory drops, assigned or sold-out nights are refused, removal keeps past nights', async () => {
    const a = await book(2, 3);
    await assign(a, '101');

    expect(await call(createRoomBlock, { roomId: rooms['102'], type: 'out_of_order', from: day(0), to: day(2), reason: 'AC repair' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_hks');

    expect(await call(createRoomBlock, { roomId: rooms['101'], type: 'out_of_order', from: day(1), to: day(4), reason: 'AC repair' }))
      .toMatchObject({ ok: false, error: { code: 'ROOM_CONFLICT', fieldErrors: { holders: ['POK-100001'] } } });

    const block = await call(createRoomBlock, { roomId: rooms['102'], type: 'out_of_order', from: day(0), to: day(3), reason: 'AC repair' });

    expect(block.ok).toBe(true);
    expect(await ooo()).toEqual([1, 1, 1, 0, 0, 0]);

    as('user_fd');

    // The blocked room can't be assigned; the type now sells 2 rooms on those nights
    const b = await book(1, 2);

    expect(await assign(b, '102')).toMatchObject({ ok: false, error: { code: 'ROOM_CONFLICT', fieldErrors: { holders: ['out_of_order'] } } });

    await book(1, 2);

    expect((await call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: day(1), departure: day(2), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null })).error.code).toBe('NO_AVAILABILITY');

    as('user_hks');

    // Night 1 is sold to capacity: blocking another room would oversell it
    expect(await call(createRoomBlock, { roomId: rooms['103'], type: 'out_of_order', from: day(1), to: day(2), reason: 'Paint' }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { roomId: ['oversold'], nights: [day(1)] } } });
    expect(await call(createRoomBlock, { roomId: rooms['103'], type: 'out_of_order', from: day(-1), to: day(1), reason: 'Paint' }))
      .toMatchObject({ ok: false, error: { fieldErrors: { from: ['past'] } } });

    await setBusinessDate(day(1));

    expect((await call(removeRoomBlock, { id: block.data.id })).ok).toBe(true);
    expect(await ooo()).toEqual([1, 0, 0, 0, 0, 0]);

    const left = await db().select({ start: roomAssignment.startDate, end: roomAssignment.endDate }).from(roomAssignment).where(and(eq(roomAssignment.roomId, rooms['102']!), isNull(roomAssignment.releasedAt)));

    expect(left).toEqual([{ start: day(0), end: day(1) }]);
    expect(await call(removeRoomBlock, { id: block.data.id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('flags a room out of service without taking it from inventory or from manual assignment', async () => {
    as('user_hks');

    expect((await call(createRoomBlock, { roomId: rooms['103'], type: 'out_of_service', from: day(0), to: day(5), reason: 'TV broken' })).ok).toBe(true);
    expect(await call(createRoomBlock, { roomId: rooms['103'], type: 'out_of_service', from: day(2), to: day(3), reason: 'Again' })).toMatchObject({ ok: false, error: { code: 'ROOM_CONFLICT' } });
    expect(await ooo()).toEqual([0, 0, 0, 0, 0, 0]);

    as('user_fd');
    const a = await book(1, 2);

    expect(await assign(a, '103')).toMatchObject({ ok: true, data: { outOfService: true } });
  });

  it('auto-assigns a day\'s arrivals: inspected before clean before dirty, longest stays first, skipping blocked rooms', async () => {
    const short = await book(1, 2);
    const long = await book(1, 4);
    const placed = await book(1, 2);
    await assign(placed, '101');
    const other = await book(2, 3);
    as('user_hks');
    await call(createRoomBlock, { roomId: rooms['103'], type: 'out_of_service', from: day(3), to: day(4), reason: 'TV broken' });
    as('user_fd');

    // 103 (inspected) is out of service on night 3, so the long stay gets 102 (clean); the short one is left
    expect(await call(autoAssignRooms, { date: day(1) })).toMatchObject({ ok: true, data: { assigned: 2, unassigned: [] } });
    expect(await holds(long)).toEqual([`102 ${day(1)}/${day(4)}`]);
    expect(await holds(short)).toEqual([`103 ${day(1)}/${day(2)}`]);
    expect(await holds(placed)).toEqual([`101 ${day(1)}/${day(2)}`]);
    expect(await holds(other)).toEqual([]);

    // A fourth arrival on night 1 has no room left (all three are taken)
    await db().update(roomTypeInventory).set({ overbookAllowance: 1 }).where(eq(roomTypeInventory.stayDate, day(1)));
    const extra = await book(1, 2);

    expect(await call(autoAssignRooms, { date: day(1) })).toMatchObject({ ok: true, data: { assigned: 0, unassigned: ['POK-100005'] } });
    expect(await holds(extra)).toEqual([]);
  });

  it('enforces the exclusion and release-only rows in the database itself', async () => {
    const a = await book(1, 3);
    await assign(a, '101');
    const hold = { orgId: ORG, propertyId: ids.pokhara, roomId: rooms['101']!, kind: 'block' as const, blockType: 'out_of_order' as const, blockReason: 'Leak', startDate: day(2), endDate: day(4) };
    const error = await systemTransaction(db(), tx => tx.insert(roomAssignment).values(hold)).catch((e: unknown) => e);

    expect(translatePgError(error)).toMatchObject({ code: 'ROOM_CONFLICT' });

    // Out-of-service blocks don't take part
    await systemTransaction(db(), tx => tx.insert(roomAssignment).values({ ...hold, blockType: 'out_of_service' }));

    const moved = await systemTransaction(db(), tx => tx.update(roomAssignment).set({ endDate: day(5) }).where(eq(roomAssignment.reservationId, a))).catch((e: unknown) => e);

    expect(translatePgError(moved)).toMatchObject({ code: 'APPEND_ONLY' });
  });

  it('reads the tape chart: holds per room, clipped to the window, and unassigned nights packed in lanes (Unit 2.5)', async () => {
    const a = await book(0, 3);
    const b = await book(5, 9);
    await book(1, 4);
    const e = await book(1, 4);
    const x = await book(2, 3, ids.ste);
    await assign(a, '101');
    await assign(b, '102');
    await assign(e, '103');

    expect((await call(unassignRoom, { reservationId: e, from: day(3) })).ok).toBe(true);
    expect((await call(cancelReservation, { id: x, version: 1, reason: 'Plans changed', waiveFee: false })).ok).toBe(true);

    as('user_hks');

    expect((await call(createRoomBlock, { roomId: rooms['201'], type: 'out_of_order', from: day(0), to: day(2), reason: 'Leak' })).ok).toBe(true);
    expect((await call(createRoomBlock, { roomId: rooms['101'], type: 'out_of_service', from: day(0), to: day(2), reason: 'TV remote' })).ok).toBe(true);

    const ctx = { orgId: ORG, propertyId: ids.pokhara, businessDate: TODAY } as TenantContext;
    const short = (bar: TapeBar) => `${bar.stay?.confirmationNo ?? bar.kind} ${bar.start}/${bar.end}${bar.continuesBefore ? ' <' : ''}${bar.continuesAfter ? ' >' : ''}`;

    const chart = await getTapeChart(ctx, TODAY, 7);

    expect(chart.days).toHaveLength(7);
    expect(chart.end).toBe(day(7));
    expect(chart.types.map(t => [t.code, t.rooms.map(r => `${r.number} ${r.hkStatus} ${r.bars.map(short).join(', ')}`)])).toEqual([
      ['DLX', [`101 dirty POK-100001 ${day(0)}/${day(3)}`, `102 clean POK-100002 ${day(5)}/${day(7)} >`, `103 inspected POK-100004 ${day(1)}/${day(3)}`]],
      ['STE', [`201 clean out_of_order ${day(0)}/${day(2)}`]],
    ]);
    expect(chart.types[0]!.rooms[0]!.outOfService).toEqual([{ start: day(0), end: day(2), reason: 'TV remote' }]);
    expect(chart.types[0]!.rooms[0]!.bars[0]!.stay).toMatchObject({ reservationId: a, guestName: 'Asha', status: 'confirmed', arrival: day(0), departure: day(3), adults: 2 });
    // c and the night e has no room for overlap, so they take two lanes; the cancelled stay has none
    expect(chart.types[0]!.unassigned.map(lane => lane.map(short))).toEqual([[`POK-100003 ${day(1)}/${day(4)}`], [`POK-100004 ${day(3)}/${day(4)}`]]);
    expect(chart.types[1]!.unassigned).toEqual([]);

    const later = await getTapeChart(ctx, day(3), 7);

    expect(later.types[0]!.rooms.map(r => r.bars.map(short))).toEqual([[], [`POK-100002 ${day(5)}/${day(9)}`], []]);
    expect(later.types[0]!.unassigned.map(lane => lane.map(short))).toEqual([[`POK-100003 ${day(3)}/${day(4)} <`], [`POK-100004 ${day(3)}/${day(4)}`]]);
  });
});
