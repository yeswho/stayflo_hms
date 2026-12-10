import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, chargeCode, guest, menuCategory, menuItem, organization, orgMember, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { rotateRoomQr } from './actions';
import { getGuestMenu, getRoomQrSheet } from './queries';
import { roomQr } from './schema';
import { resolveRoomQr } from './service/qr';

// Room QR codes and the public guest menu (Unit 5.3, FR-20.3, ADR-026): every room has a code, the
// resolver is the only way in without a session, rotation kills the old code, and the menu shows only
// for a room with a checked-in stay.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const OTHER = 'org_everest';
const TODAY = '2026-12-07';
type Result = { ok: boolean; data?: any; error?: any };

describe('room QR codes and the guest menu (Unit 5.3)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const tokenOf = async (roomId: string) => (await systemTransaction(db(), tx => tx.select({ token: roomQr.token }).from(roomQr).where(eq(roomQr.roomId, roomId))))[0]!.token;
  const rotate = (roomId: string) => (rotateRoomQr as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, input: { roomId } });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 }, { id: OTHER, name: 'Everest', clerkUpdatedAt: 1 }]);
      await tx.insert(orgMember).values(['user_gm', 'user_fd'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Lakeside Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { ...s, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      const codes = await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode);
      const code = (c: string) => codes.find(row => row.code === c)!.id;

      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.type = type!.id;
      const rooms = await tx.insert(room).values(['101', '102', '103', '104'].map(number => ({ ...s, roomTypeId: type!.id, number }))).returning({ id: room.id, number: room.number });
      for (const r of rooms) {
        ids[r.number] = r.id;
      }
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: guest.id });
      const book = async (no: string, roomNo: string, status: 'confirmed' | 'checked_in' | 'checked_out', arrival: string, departure: string) => {
        const [row] = await tx.insert(reservation).values({ ...s, confirmationNo: no, guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival, departure, adults: 2, status, source: 'phone', ...(status !== 'confirmed' && { checkedInAt: new Date('2026-12-04T10:00:00Z') }), ...(status === 'checked_out' && { checkedOutAt: new Date('2026-12-07T05:00:00Z') }) }).returning({ id: reservation.id });
        await tx.insert(roomAssignment).values({ ...s, roomId: ids[roomNo]!, kind: 'reservation', reservationId: row!.id, startDate: arrival, endDate: departure });
      };
      await book('R-1', '101', 'checked_in', '2026-12-06', '2026-12-09'); // in house
      await book('R-2', '102', 'checked_in', '2026-12-05', TODAY); // leaving today, not yet checked out
      await book('R-3', '103', 'confirmed', TODAY, '2026-12-08'); // arriving, not checked in
      await book('R-4', '104', 'checked_out', '2026-12-04', TODAY);

      const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains', nameNe: 'मुख्य परिकार', sort: 1 }).returning({ id: menuCategory.id });
      const [drinks] = await tx.insert(menuCategory).values({ ...s, name: 'Drinks', sort: 2 }).returning({ id: menuCategory.id });
      const [closed] = await tx.insert(menuCategory).values({ ...s, name: 'Seasonal', sort: 3, isActive: false }).returning({ id: menuCategory.id });
      const dish = { ...s, currency: 'NPR', avgPrepMinutes: 20 };
      await tx.insert(menuItem).values([
        { ...dish, categoryId: mains!.id, name: 'Chicken momo', nameNe: 'कुखुराको मःम', chargeCodeId: code('FOOD'), priceMinor: 45000n },
        { ...dish, categoryId: mains!.id, name: 'Dal bhat', chargeCodeId: code('FOOD'), priceMinor: 65000n, isAvailable: false },
        { ...dish, categoryId: mains!.id, name: 'Old special', chargeCodeId: code('FOOD'), priceMinor: 50000n, isActive: false },
        { ...dish, categoryId: drinks!.id, name: 'Masala tea', chargeCodeId: code('BEV'), priceMinor: 12000n, avgPrepMinutes: 5 },
        { ...dish, categoryId: closed!.id, name: 'Sel roti', chargeCodeId: code('FOOD'), priceMinor: 9000n },
      ]);

      const [o] = await tx.insert(property).values({ orgId: OTHER, slug: 'everest', name: 'Everest View', currentBusinessDate: TODAY }).returning({ id: property.id });
      const [otype] = await tx.insert(roomType).values({ orgId: OTHER, propertyId: o!.id, code: 'STD', name: 'Standard', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      const [oroom] = await tx.insert(room).values({ orgId: OTHER, propertyId: o!.id, roomTypeId: otype!.id, number: '1' }).returning({ id: room.id });
      ids.other = o!.id;
      ids.otherRoom = oroom!.id;
    });
    h.session = { userId: 'user_gm', orgId: ORG, orgRole: 'org:member' };
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('gives every room a code when it is created, also under the app role, in the token format', async () => {
    await tenantTransaction(db(), { orgId: ORG }, tx => tx.insert(room).values({ orgId: ORG, propertyId: ids.pokhara!, roomTypeId: ids.type!, number: '201' }));

    const codes = await systemTransaction(db(), tx => tx.select({ roomId: roomQr.roomId, token: roomQr.token }).from(roomQr));
    const rooms = await systemTransaction(db(), tx => tx.select({ id: room.id }).from(room));

    expect(codes.map(c => c.roomId).sort()).toEqual(rooms.map(r => r.id).sort());
    expect(codes.every(c => /^[\w-]{43}$/.test(c.token))).toBe(true);
    expect(new Set(codes.map(c => c.token)).size).toBe(codes.length);
  });

  it('resolves a code to its own tenant only, and reveals nothing else without a session', async () => {
    const mine = await anonymousTransaction(db(), tx => resolveRoomQr(tx, '0'.repeat(43)));
    const otherToken = await tokenOf(ids.otherRoom!);
    const other = await anonymousTransaction(db(), tx => resolveRoomQr(tx, otherToken));
    const readable = await anonymousTransaction(db(), tx => tx.select().from(roomQr));

    expect(mine).toBeNull();
    expect(other).toEqual({ orgId: OTHER, propertyId: ids.other, roomId: ids.otherRoom });
    expect(readable).toEqual([]);
    // Junk is never sent to the database
    expect(await anonymousTransaction(db(), tx => resolveRoomQr(tx, `x' or 1=1 --`))).toBeNull();
  });

  it('stops resolving a code for an inactive room or property', async () => {
    const token = await tokenOf(ids['101']!);
    await systemTransaction(db(), tx => tx.update(room).set({ isActive: false }).where(eq(room.id, ids['101']!)));

    expect(await anonymousTransaction(db(), tx => resolveRoomQr(tx, token))).toBeNull();

    await systemTransaction(db(), async (tx) => {
      await tx.update(room).set({ isActive: true }).where(eq(room.id, ids['101']!));
      await tx.update(property).set({ isActive: false }).where(eq(property.id, ids.pokhara!));
    });

    expect(await anonymousTransaction(db(), tx => resolveRoomQr(tx, token))).toBeNull();
  });

  it('rotates a code: the old one stops working at once, and the audit never records a token', async () => {
    const old = await tokenOf(ids['101']!);

    expect(await rotate(ids['101']!)).toMatchObject({ ok: true });

    const fresh = await tokenOf(ids['101']!);

    expect(fresh).not.toBe(old);
    expect(await getGuestMenu(old)).toBeNull();
    expect(await getGuestMenu(fresh)).not.toBeNull();

    const [entry] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'room_qr.rotated')));

    expect(entry).toMatchObject({ entityId: ids['101'], actorUserId: 'user_gm', after: { number: '101' } });
    expect(JSON.stringify(entry)).not.toContain(fresh);

    const sheet = await getRoomQrSheet({ orgId: ORG, propertyId: ids.pokhara } as never);

    expect(sheet.map(r => r.number)).toEqual(['101', '102', '103', '104']);
    expect(sheet[0]).toMatchObject({ token: fresh, roomTypeName: 'Deluxe' });
    expect(sheet[0]!.rotatedAt).not.toBeNull();
  });

  it('lets only room_qr.manage rotate, and only rooms of this property', async () => {
    expect(await rotate(ids.otherRoom!)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    h.session = { userId: 'user_fd', orgId: ORG, orgRole: 'org:member' };

    expect(await rotate(ids['101']!)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('shows the menu only for a checked-in stay, with available items and the taxes that apply', async () => {
    const menu = await getGuestMenu(await tokenOf(ids['101']!));

    expect(menu).toMatchObject({ propertyName: 'Lakeside Pokhara', roomNumber: '101', currency: 'NPR' });
    expect(menu!.categories.map(c => c.name)).toEqual(['Mains', 'Drinks']);
    expect(menu!.items.map(i => [i.name, i.priceMinor])).toEqual([['Chicken momo', '45000'], ['Masala tea', '12000']]);
    expect(Object.values(menu!.taxes)[0]!.map(t => [t.rateBps, t.inclusive])).toEqual([[1000, false], [1300, false]]);

    // Leaving today but still checked in: breakfast before checkout
    expect(await getGuestMenu(await tokenOf(ids['102']!))).not.toBeNull();
    // Arriving but not checked in, checked out, or no stay at all: the same null
    expect(await getGuestMenu(await tokenOf(ids['103']!))).toBeNull();
    expect(await getGuestMenu(await tokenOf(ids['104']!))).toBeNull();
    expect(await getGuestMenu(await tokenOf(ids.otherRoom!))).toBeNull();
  });

  it('keeps the trigger, resolver and token generator in place', async () => {
    const functions = await systemTransaction(db(), tx => tx.execute(sql`select proname, prosecdef from pg_proc where proname like 'stayflo_%room%' order by proname`));

    expect((functions as unknown as { rows: { proname: string; prosecdef: boolean }[] }).rows).toEqual([
      { proname: 'stayflo_new_room_token', prosecdef: false },
      { proname: 'stayflo_resolve_room_qr', prosecdef: true },
      { proname: 'stayflo_room_qr_on_room', prosecdef: false },
    ]);
  });
});
