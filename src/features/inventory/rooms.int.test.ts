import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember, room, roomType } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { bulkAddRooms, createRoom, createRoomType, setRoomActive, setRoomTypeActive, updateRoom, updateRoomType } from './actions';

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
const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};

const deluxe = { code: 'dlx', name: 'Deluxe Double', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 };

describe('room types and rooms (Unit 1.1)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', kathmandu: '', otherOrgHotel: '' };
  const at = (input: unknown, slug: 'pokhara' | 'kathmandu' = 'pokhara') =>
    ({ input, propertySlug: slug, propertyId: ids[slug], idempotencyKey: crypto.randomUUID() });
  const data = <T>(result: { ok: boolean; data?: T }) => {
    expect(result).toMatchObject({ ok: true });

    return result.data as T;
  };
  const newType = async (overrides: Record<string, unknown> = {}, slug: 'pokhara' | 'kathmandu' = 'pokhara') =>
    data<{ id: string }>(await createRoomType(at({ ...deluxe, ...overrides }, slug))).id;
  const roomsOf = (propertyId: string) =>
    db().select({ number: room.number, floor: room.floor, isActive: room.isActive }).from(room).where(eq(room.propertyId, propertyId));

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
        member(ORG, 'user_fd'),
        member(OTHER_ORG, 'user_other_admin', 'org:admin'),
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-07' },
        { orgId: ORG, slug: 'kathmandu', name: 'Kathmandu', currentBusinessDate: '2026-12-07' },
        { orgId: OTHER_ORG, slug: 'pokhara', name: 'Other Pokhara', currentBusinessDate: '2026-12-07' },
      ]).returning({ id: property.id, orgId: property.orgId, slug: property.slug });
      ids.pokhara = rows.find(r => r.orgId === ORG && r.slug === 'pokhara')!.id;
      ids.kathmandu = rows.find(r => r.slug === 'kathmandu')!.id;
      ids.otherOrgHotel = rows.find(r => r.orgId === OTHER_ORG)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('room types', () => {
    it('lets the GM create one, storing the code uppercase, and audits it', async () => {
      as('user_gm');
      const id = await newType();

      expect(await db().select().from(roomType).where(eq(roomType.id, id))).toEqual([
        expect.objectContaining({ orgId: ORG, propertyId: ids.pokhara, code: 'DLX', name: 'Deluxe Double', maxOccupancy: 3, isActive: true }),
      ]);
      expect(await db().select({ actor: auditLog.actorUserId, propertyId: auditLog.propertyId }).from(auditLog).where(eq(auditLog.action, 'room_type.created'))).toEqual([
        { actor: 'user_gm', propertyId: ids.pokhara },
      ]);
    });

    it('rejects a duplicate code at the same property, but not at another property', async () => {
      as('user_owner', 'org:admin');
      await newType();

      expect(await createRoomType(at({ ...deluxe, code: 'DLX ' }))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { code: ['taken'] } } });

      await newType({}, 'kathmandu');

      expect(await db().select({ code: roomType.code }).from(roomType)).toHaveLength(2);
    });

    it('validates occupancy limits on the field to fix', async () => {
      as('user_gm');

      for (const [overrides, field] of [
        [{ baseOccupancy: 4 }, 'baseOccupancy'],
        [{ maxAdults: 4 }, 'maxAdults'],
        [{ maxChildren: 3 }, 'maxChildren'],
        [{ maxOccupancy: 0 }, 'maxOccupancy'],
        [{ code: 'Deluxe Room' }, 'code'],
        [{ code: '-DLX' }, 'code'],
        [{ name: '  ' }, 'name'],
      ] as const) {
        const result = await createRoomType(at({ ...deluxe, ...overrides }));

        expect(result, JSON.stringify(overrides)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
        expect(result.ok ? {} : result.error.fieldErrors).toHaveProperty(field);
      }
    });

    it('updates a room type and audits only the changed fields', async () => {
      as('user_gm');
      const id = await newType();

      expect(await updateRoomType(at({ ...deluxe, id, name: 'Deluxe King', maxChildren: 2 }))).toMatchObject({ ok: true, data: { changed: ['name', 'maxChildren'] } });

      const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'room_type.updated'));

      expect([entry?.before, entry?.after]).toEqual([{ name: 'Deluxe Double', maxChildren: 1 }, { name: 'Deluxe King', maxChildren: 2 }]);
    });

    it('won\'t deactivate a type that still has active rooms', async () => {
      as('user_gm');
      const id = await newType();
      const r = await createRoom(at({ number: '101', roomTypeId: id }));

      expect(await setRoomTypeActive(at({ id, active: false }))).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

      await setRoomActive(at({ id: data<{ id: string }>(r).id, active: false }));

      expect(await setRoomTypeActive(at({ id, active: false }))).toMatchObject({ ok: true });
      expect(await createRoom(at({ number: '102', roomTypeId: id }))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { roomTypeId: ['inactive'] } } });
    });
  });

  describe('rooms', () => {
    it('creates a room, normalising the number and deduplicating features', async () => {
      as('user_gm');
      const typeId = await newType();

      expect(await createRoom(at({ number: ' 2a ', floor: '2', roomTypeId: typeId, features: ['balcony', 'balcony', 'mountain view'] }))).toMatchObject({ ok: true });
      expect(await db().select({ number: room.number, features: room.features, hkStatus: room.hkStatus, serviceStatus: room.serviceStatus }).from(room)).toEqual([
        { number: '2A', features: ['balcony', 'mountain view'], hkStatus: 'clean', serviceStatus: 'in_service' },
      ]);
    });

    it('rejects a duplicate number at the property', async () => {
      as('user_gm');
      const typeId = await newType();
      await createRoom(at({ number: '101', roomTypeId: typeId }));

      expect(await createRoom(at({ number: '101', roomTypeId: typeId }))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { number: ['taken'] } } });
    });

    it('bulk-adds a numbered range on one floor in one audited step', async () => {
      as('user_gm');
      const typeId = await newType();

      expect(await bulkAddRooms(at({ roomTypeId: typeId, prefix: '', from: 101, to: 112, floor: '1', features: [] }))).toMatchObject({ ok: true, data: { count: 12 } });
      expect((await roomsOf(ids.pokhara)).map(r => r.number).sort()).toEqual(Array.from({ length: 12 }, (_, i) => String(101 + i)));
      expect(await db().select({ after: auditLog.after }).from(auditLog).where(eq(auditLog.action, 'room.bulk_created'))).toEqual([
        { after: expect.objectContaining({ numbers: expect.arrayContaining(['101', '112']), floor: '1' }) },
      ]);
    });

    it('rejects a whole bulk add that overlaps existing numbers, naming them', async () => {
      as('user_gm');
      const typeId = await newType();
      await bulkAddRooms(at({ roomTypeId: typeId, from: 105, to: 106 }));

      const result = await bulkAddRooms(at({ roomTypeId: typeId, from: 101, to: 110 }));

      expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { taken: ['105', '106'] } } });
      expect(await roomsOf(ids.pokhara)).toHaveLength(2);
    });

    it('limits a bulk add to 200 rooms and valid numbers', async () => {
      as('user_gm');
      const typeId = await newType();

      expect(await bulkAddRooms(at({ roomTypeId: typeId, from: 1, to: 201 }))).toMatchObject({ ok: false, error: { fieldErrors: { to: expect.anything() } } });
      expect(await bulkAddRooms(at({ roomTypeId: typeId, from: 10, to: 9 }))).toMatchObject({ ok: false, error: { fieldErrors: { to: expect.anything() } } });
      expect(await bulkAddRooms(at({ roomTypeId: typeId, prefix: 'WING', from: 100000, to: 100001 }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });

    it('updates a room\'s number, floor and type, keeping numbers unique', async () => {
      as('user_gm');
      const [standard, suite] = [await newType({ code: 'STD' }), await newType({ code: 'STE' })];
      const first = data<{ id: string }>(await createRoom(at({ number: '101', roomTypeId: standard })));
      await createRoom(at({ number: '102', roomTypeId: standard }));

      expect(await updateRoom(at({ id: first.id, number: '102', roomTypeId: standard }))).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
      expect(await updateRoom(at({ id: first.id, number: '101', floor: '1', roomTypeId: suite, features: ['jacuzzi'] }))).toMatchObject({
        ok: true,
        data: { changed: ['floor', 'roomTypeId', 'features'] },
      });
    });

    it('deactivates and reactivates a room', async () => {
      as('user_gm');
      const typeId = await newType();
      const { id } = data<{ id: string }>(await createRoom(at({ number: '101', roomTypeId: typeId })));

      await setRoomActive(at({ id, active: false }));

      expect(await roomsOf(ids.pokhara)).toEqual([expect.objectContaining({ isActive: false })]);

      await setRoomActive(at({ id, active: true }));

      expect(await roomsOf(ids.pokhara)).toEqual([expect.objectContaining({ isActive: true })]);
    });

    it('creates once when the same submission is retried', async () => {
      as('user_gm');
      const typeId = await newType();
      const call = at({ roomTypeId: typeId, from: 1, to: 3 });

      expect(await bulkAddRooms(call)).toEqual(await bulkAddRooms(call));
      expect(await roomsOf(ids.pokhara)).toHaveLength(3);
    });
  });

  describe('permissions and isolation', () => {
    it('refuses front desk staff and audits the denial', async () => {
      as('user_owner', 'org:admin');
      const typeId = await newType();
      as('user_fd');

      for (const result of [
        await createRoomType(at({ ...deluxe, code: 'STD' })),
        await createRoom(at({ number: '101', roomTypeId: typeId })),
        await bulkAddRooms(at({ roomTypeId: typeId, from: 1, to: 2 })),
        await setRoomTypeActive(at({ id: typeId, active: false })),
      ]) {
        expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      }

      expect(await db().select().from(auditLog).where(and(eq(auditLog.outcome, 'denied'), eq(auditLog.actorUserId, 'user_fd')))).toHaveLength(4);
      expect(await roomsOf(ids.pokhara)).toEqual([]);
    });

    it('treats another property\'s room type as missing, so rooms can\'t cross hotels', async () => {
      as('user_owner', 'org:admin');
      const kathmanduType = await newType({}, 'kathmandu');

      expect(await createRoom(at({ number: '101', roomTypeId: kathmanduType }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await setRoomTypeActive(at({ id: kathmanduType, active: false }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    });

    it('enforces the property match in the database too (composite FK)', async () => {
      as('user_owner', 'org:admin');
      const kathmanduType = await newType({}, 'kathmandu');

      const insert = tenantTransaction(db(), { orgId: ORG }, tx => tx.insert(room).values({ orgId: ORG, propertyId: ids.pokhara, roomTypeId: kathmanduType, number: '101' }));

      await expect(insert).rejects.toMatchObject({ cause: { code: '23503' } });
    });

    it('can\'t reach another org\'s rooms through its own property slug', async () => {
      as('user_other_admin', 'org:admin', OTHER_ORG);
      const theirs = data<{ id: string }>(await createRoomType({ input: deluxe, propertySlug: 'pokhara', propertyId: ids.otherOrgHotel, idempotencyKey: crypto.randomUUID() })).id;
      as('user_owner', 'org:admin');

      expect(await updateRoomType(at({ ...deluxe, id: theirs, name: 'hijacked' }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
      expect(await db().select({ name: roomType.name }).from(roomType).where(eq(roomType.id, theirs))).toEqual([{ name: 'Deluxe Double' }]);
    });
  });
});
