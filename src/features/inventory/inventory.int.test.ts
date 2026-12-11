import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, outbox, property, propertyMember, room, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { bulkAddRooms, createRoomType, setOverbookAllowance, setRoomActive, setRoomTypeActive, updateRoom } from './actions';
import { materializeAll, materializeProperty } from './jobs';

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
const OTHER_ORG = 'org_other';
const TODAY = '2026-12-07'; // every property's business date
const LAST_NIGHT = addDays(TODAY, 729);

const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};

const typeInput = (code: string) => ({ code, name: `Type ${code}`, baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 });

/** Postgres error code from a rejection, whether or not Drizzle wrapped it. */
async function pgCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

describe('room type inventory (Unit 1.2)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', kathmandu: '', closed: '', otherOrgHotel: '' };
  const at = (input: unknown) => ({ input, propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID() });
  const data = <T>(result: { ok: boolean; data?: T }) => {
    expect(result).toMatchObject({ ok: true });

    return result.data as T;
  };
  const newType = async (code: string) => data<{ id: string }>(await createRoomType(at(typeInput(code)))).id;
  const addRooms = async (roomTypeId: string, from: number, to: number) => data(await bulkAddRooms(at({ roomTypeId, from, to })));
  const roomId = async (number: string) => (await db().select({ id: room.id }).from(room).where(eq(room.number, number)))[0]!.id;

  /** Rows of one type, as `night → physical` (or another column). */
  const nightsOf = async (roomTypeId: string, column: 'physical' | 'overbookAllowance' = 'physical') => {
    const rows = await db()
      .select({ night: roomTypeInventory.stayDate, value: roomTypeInventory[column] })
      .from(roomTypeInventory)
      .where(eq(roomTypeInventory.roomTypeId, roomTypeId))
      .orderBy(asc(roomTypeInventory.stayDate));
    return rows;
  };
  const distinctValues = async (roomTypeId: string, column: 'physical' | 'overbookAllowance' = 'physical') =>
    [...new Set((await nightsOf(roomTypeId, column)).map(row => row.value))];
  /** Simulates a booking (Unit 2.2) by writing `sold` directly, as the superuser. */
  const sell = (roomTypeId: string, night: string, sold: number) =>
    db().update(roomTypeInventory).set({ sold }).where(and(eq(roomTypeInventory.roomTypeId, roomTypeId), eq(roomTypeInventory.stayDate, night)));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (orgId: string, userId: string, clerkRole = 'org:member') =>
      ({ orgId, userId, clerkRole, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values([
        member(ORG, 'user_owner', 'org:admin'),
        member(ORG, 'user_gm'),
        member(ORG, 'user_rm'),
        member(ORG, 'user_fd'),
        member(OTHER_ORG, 'user_other_admin', 'org:admin'),
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY },
        { orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: TODAY },
        { orgId: ORG, slug: 'closed', name: 'Closed', currentBusinessDate: TODAY, isActive: false },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other Pokhara', currentBusinessDate: TODAY },
      ]).returning({ id: property.id, orgId: property.orgId, slug: property.slug });
      ids.pokhara = rows.find(r => r.orgId === ORG && r.slug === 'pokhara')!.id;
      ids.kathmandu = rows.find(r => r.slug === 'kathmandu')!.id;
      ids.closed = rows.find(r => r.slug === 'closed')!.id;
      ids.otherOrgHotel = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_rm', role: 'revenue_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
    as('user_gm');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('materialization', () => {
    it('creates 730 nights from the business date when a room type is created, with no rooms yet', async () => {
      const id = await newType('DLX');
      const nights = await nightsOf(id);

      expect(nights).toHaveLength(730);
      expect(nights[0]).toEqual({ night: TODAY, value: 0 });
      expect(nights.at(-1)!.night).toBe(LAST_NIGHT);
    });

    it('is idempotent: running the job again creates nothing and keeps the counters', async () => {
      const id = await newType('DLX');
      await addRooms(id, 101, 104);
      await sell(id, TODAY, 2);

      const run = () => tenantTransaction(db(), { orgId: ORG }, tx =>
        materializeProperty({ tx, orgId: ORG, payload: { propertyId: ids.pokhara }, jobId: 'j', attempt: 1 }));

      expect(await run()).toEqual({ created: 0, from: TODAY });
      expect(await run()).toEqual({ created: 0, from: TODAY });
      expect(await nightsOf(id)).toHaveLength(730);
      expect(await distinctValues(id)).toEqual([4]);

      const [first] = await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).where(and(eq(roomTypeInventory.roomTypeId, id), eq(roomTypeInventory.stayDate, TODAY)));

      expect(first!.sold).toBe(2);
    });

    it('tops up the horizon when the business date moves on', async () => {
      const id = await newType('DLX');
      await addRooms(id, 101, 102);
      await db().update(property).set({ currentBusinessDate: addDays(TODAY, 3) }).where(eq(property.id, ids.pokhara));

      const result = await tenantTransaction(db(), { orgId: ORG }, tx =>
        materializeProperty({ tx, orgId: ORG, payload: { propertyId: ids.pokhara }, jobId: 'j', attempt: 1 }));

      expect(result).toEqual({ created: 3, from: addDays(TODAY, 3) });

      const nights = await nightsOf(id);

      expect(nights).toHaveLength(733);
      expect(nights.at(-1)).toEqual({ night: addDays(LAST_NIGHT, 3), value: 2 });
    });

    it('queues one materialize job per active property from the daily fan-out, once per business date', async () => {
      const run = () => systemTransaction(db(), tx => materializeAll({ tx, orgId: null, payload: {}, jobId: 'j', attempt: 1 }));

      expect(await run()).toEqual({ properties: 3 });

      await run();
      const queued = await db()
        .select({ orgId: outbox.orgId, payload: outbox.payload })
        .from(outbox)
        .where(eq(outbox.topic, 'inventory.materialize'));

      expect(queued).toHaveLength(3);
      expect(queued).toEqual(expect.arrayContaining([
        { orgId: ORG, payload: { propertyId: ids.pokhara } },
        { orgId: ORG, payload: { propertyId: ids.kathmandu } },
        { orgId: OTHER_ORG, payload: { propertyId: ids.otherOrgHotel } },
      ]));
    });
  });

  describe('physical rooms follow the room list from the business date on', () => {
    it('adding rooms changes future nights only, never past ones', async () => {
      const id = await newType('DLX');
      const yesterday = addDays(TODAY, -1);
      await db().insert(roomTypeInventory).values({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: id, stayDate: yesterday, physical: 0 });

      await addRooms(id, 101, 103);
      const nights = await nightsOf(id);

      expect(nights[0]).toEqual({ night: yesterday, value: 0 });
      expect(new Set(nights.slice(1).map(row => row.value))).toEqual(new Set([3]));
    });

    it('moves a room between types and takes deactivated rooms out', async () => {
      const dlx = await newType('DLX');
      const std = await newType('STD');
      await addRooms(dlx, 101, 103);
      await addRooms(std, 201, 202);
      const room101 = await roomId('101');

      data(await updateRoom(at({ id: room101, number: '101', floor: null, roomTypeId: std, features: [] })));

      expect(await distinctValues(dlx)).toEqual([2]);
      expect(await distinctValues(std)).toEqual([3]);

      data(await setRoomActive(at({ id: room101, active: false })));

      expect(await distinctValues(std)).toEqual([2]);

      data(await setRoomActive(at({ id: room101, active: true })));

      expect(await distinctValues(std)).toEqual([3]);
    });

    it('fills the nights a type missed while it was inactive', async () => {
      const id = await newType('DORM');
      data(await setRoomTypeActive(at({ id, active: false })));
      await db().update(property).set({ currentBusinessDate: addDays(TODAY, 2) }).where(eq(property.id, ids.pokhara));

      data(await setRoomTypeActive(at({ id, active: true })));

      expect((await nightsOf(id)).at(-1)!.night).toBe(addDays(LAST_NIGHT, 2));
    });

    it('refuses to take a room out when that would oversell a night, naming the nights', async () => {
      const id = await newType('DLX');
      await addRooms(id, 101, 102);
      await sell(id, addDays(TODAY, 5), 2);

      const result = await setRoomActive(at({ id: await roomId('101'), active: false }));

      expect(result).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', fieldErrors: { inventory: ['oversold'], nights: [addDays(TODAY, 5)] } },
      });
      expect(await distinctValues(id)).toEqual([2]);
      expect((await db().select({ isActive: room.isActive }).from(room).where(eq(room.number, '101')))[0]!.isActive).toBe(true);
    });
  });

  describe('the capacity CHECK (ADR-005)', () => {
    it('rejects sold above physical − out of order + allowance on any code path', async () => {
      const id = await newType('DLX');
      await addRooms(id, 101, 102);

      expect(await pgCode(sell(id, TODAY, 3))).toBe('23514');

      await db().update(roomTypeInventory).set({ overbookAllowance: 1 }).where(and(eq(roomTypeInventory.roomTypeId, id), eq(roomTypeInventory.stayDate, TODAY)));
      await sell(id, TODAY, 3);

      expect(await pgCode(db().update(roomTypeInventory).set({ outOfOrder: 1 }).where(and(eq(roomTypeInventory.roomTypeId, id), eq(roomTypeInventory.stayDate, TODAY))))).toBe('23514');
      expect(await pgCode(sell(id, TODAY, -1))).toBe('23514');
    });
  });

  describe('overbooking allowance (FR-4.4, ADR-006)', () => {
    const range = (roomTypeId: string, from: string, to: string, allowance: number) => at({ roomTypeId, from, to, allowance });

    it('sets the allowance for exactly the nights in the range and audits it', async () => {
      const id = await newType('DLX');
      const from = addDays(TODAY, 10);
      const to = addDays(TODAY, 12);

      expect(data(await setOverbookAllowance(range(id, from, to, 2)))).toEqual({ roomTypeId: id, nights: 3 });

      const allowances = await nightsOf(id, 'overbookAllowance');

      expect(allowances.filter(row => row.value === 2).map(row => row.night)).toEqual([from, addDays(TODAY, 11), to]);

      const [entry] = await db().select({ before: auditLog.before, after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'inventory.overbook_allowance_set'));

      expect(entry).toEqual({ before: { allowances: [0] }, after: { from, to, allowance: 2, nights: 3 } });
    });

    it('lets the revenue manager set it, but not the front desk', async () => {
      const id = await newType('DLX');
      as('user_rm');

      expect(await setOverbookAllowance(range(id, TODAY, TODAY, 1))).toMatchObject({ ok: true });

      as('user_fd');

      expect(await setOverbookAllowance(range(id, TODAY, TODAY, 3))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await distinctValues(id, 'overbookAllowance')).toEqual(expect.arrayContaining([0, 1]));
    });

    it('refuses past nights, nights beyond the horizon, and a range ending before it starts', async () => {
      const id = await newType('DLX');

      expect(await setOverbookAllowance(range(id, addDays(TODAY, -1), TODAY, 1))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { from: ['past'] } } });
      expect(await setOverbookAllowance(range(id, LAST_NIGHT, addDays(LAST_NIGHT, 1), 1))).toMatchObject({
        ok: false,
        error: { code: 'VALIDATION_ERROR', fieldErrors: { to: ['beyond_horizon'], horizon: [LAST_NIGHT] } },
      });
      expect(await setOverbookAllowance(range(id, addDays(TODAY, 3), TODAY, 1))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
      expect(data(await setOverbookAllowance(range(id, LAST_NIGHT, LAST_NIGHT, 1)))).toEqual({ roomTypeId: id, nights: 1 });
    });

    it('won\'t lower the allowance below what is already sold', async () => {
      const id = await newType('DLX');
      await addRooms(id, 101, 101);
      const night = addDays(TODAY, 4);
      data(await setOverbookAllowance(range(id, night, night, 1)));
      await sell(id, night, 2);

      expect(await setOverbookAllowance(range(id, TODAY, addDays(TODAY, 9), 0))).toMatchObject({
        ok: false,
        error: { code: 'CONFLICT', fieldErrors: { allowance: ['below_sold'], nights: [night] } },
      });
    });

    it('treats another org\'s or property\'s room type as missing', async () => {
      const id = await newType('DLX');
      as('user_other_admin', 'org:admin', OTHER_ORG);

      expect(await setOverbookAllowance({ input: { roomTypeId: id, from: TODAY, to: TODAY, allowance: 1 }, propertySlug: 'pokhara', propertyId: ids.otherOrgHotel })).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
      });
      expect(await distinctValues(id, 'overbookAllowance')).toEqual([0]);
    });
  });

  it('keeps inventory rows from being deleted by the app role, except an imported room type\'s (Unit 6.4)', async () => {
    const id = await newType('DLX');
    const deleted = await tenantTransaction(db(), { orgId: ORG }, tx => tx.execute(sql`delete from room_type_inventory where room_type_id = ${id}::uuid returning 1`));

    expect((deleted as unknown as { rows: unknown[] }).rows).toEqual([]);
  });
});
