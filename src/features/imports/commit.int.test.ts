import type { TestDb } from '@tests/support/db';
import type { ImportMapping } from './fields';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, chargeCode, folio, guest, importBatch, importRow, kitchenOrder, kitchenOrderItem, menuCategory, menuItem, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, reservation, reservationNight, room, roomAssignment, roomQr, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { commitImportBatch, rollbackImportBatch, validateImport } from './actions';
import { COMMIT_CHUNK, commitChunk, rollbackBatch } from './service/commit';
import { validateBatch } from './service/validate';

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-08';

describe('chunked commit and rollback (Unit 6.4)', () => {
  let kathmandu: string;
  const db = () => h.testDb!.db;
  const asGm = () => {
    h.session = { userId: 'user_gm', orgId: ORG, orgRole: 'org:member' };
  };

  /** A parsed batch with these rows (sheet rows from 2), mapped with `mapping`. */
  async function batchOf(entity: 'rooms' | 'guests' | 'reservations' | 'menu_items', columns: string[], rows: string[][], mapping: ImportMapping) {
    const [batch] = await db().insert(importBatch).values({
      orgId: ORG,
      propertyId: entity === 'guests' ? null : kathmandu,
      entity,
      status: 'parsed',
      fileKey: 'k',
      fileName: `${entity}.csv`,
      fileFormat: 'csv',
      fileBytes: 100,
      columns,
      mapping,
      counts: { rows: rows.length, skippedEmpty: 1 },
      createdBy: 'user_gm',
    }).returning({ id: importBatch.id });
    await db().insert(importRow).values(rows.map((raw, i) => ({ orgId: ORG, batchId: batch!.id, rowNo: i + 2, raw })));
    return batch!.id;
  }

  /** Starts the check as the GM, then runs the job it queued. */
  async function check(batchId: string) {
    asGm();

    expect(await validateImport({ input: { batchId } })).toEqual({ ok: true, data: { batchId } });

    return tenantTransaction(db(), { orgId: ORG }, tx => validateBatch(tx, ORG, batchId));
  }

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    const member = (userId: string, clerkRole = 'org:member') =>
      ({ orgId: ORG, userId, clerkRole, status: 'active' as const, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 });
      await tx.insert(orgMember).values([member('user_owner', 'org:admin'), member('user_gm')]);
      const [place] = await tx.insert(property).values({ orgId: ORG, slug: 'kathmandu', name: 'Kathmandu Thamel', currentBusinessDate: TODAY }).returning({ id: property.id });
      kathmandu = place!.id;
      const s = { orgId: ORG, propertyId: kathmandu };
      await tx.insert(propertyMember).values({ ...s, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' });
      await seedAccounting(tx, s);
      const [type] = await tx.insert(roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 2, maxChildren: 1 }).returning({ id: roomType.id });
      const rooms = await tx.insert(room).values(['101', '102'].map(number => ({ ...s, roomTypeId: type!.id, number }))).returning({ id: room.id, number: room.number });
      await tx.insert(roomTypeInventory).values(Array.from({ length: 30 }, (_, i) => ({ ...s, roomTypeId: type!.id, stayDate: addDays(TODAY, i), physical: 2 })));
      const [plan] = await tx.insert(ratePlan).values({ ...s, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: ratePlan.id });
      await tx.insert(ratePrice).values(Array.from({ length: 30 }, (_, i) => ({ ...s, ratePlanId: plan!.id, roomTypeId: type!.id, stayDate: addDays(TODAY, i), amountMinor: 5000_00n })));
      const [known] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung', email: 'asha@example.com', phone: '+9779841000001' }).returning({ id: guest.id });
      // Room 102 is booked 20–22 December
      const [booked] = await tx.insert(reservation).values({ ...s, confirmationNo: 'KTM-1', guestId: known!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2026-12-20', departure: '2026-12-22', adults: 1, status: 'confirmed', source: 'phone' }).returning({ id: reservation.id });
      await tx.insert(roomAssignment).values({ ...s, roomId: rooms.find(r => r.number === '102')!.id, kind: 'reservation', reservationId: booked!.id, startDate: '2026-12-20', endDate: '2026-12-22' });
      await tx.update(roomTypeInventory).set({ sold: 1 }).where(and(eq(roomTypeInventory.roomTypeId, type!.id), eq(roomTypeInventory.stayDate, '2026-12-20')));
      await tx.update(roomTypeInventory).set({ sold: 1 }).where(and(eq(roomTypeInventory.roomTypeId, type!.id), eq(roomTypeInventory.stayDate, '2026-12-21')));
      const [mains] = await tx.insert(menuCategory).values({ ...s, name: 'Mains' }).returning({ id: menuCategory.id });
      const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, kathmandu), eq(chargeCode.code, 'FOOD')));
      await tx.insert(menuItem).values({ ...s, categoryId: mains!.id, code: 'MOMO', name: 'Momo', chargeCodeId: food!.id, priceMinor: 450_00n, currency: 'NPR' });
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  const job = <T>(fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(db(), { orgId: ORG }, fn);

  /** Checks the batch, starts the commit as the GM and runs every chunk job it queues, as the worker would. */
  async function commit(batchId: string) {
    await check(batchId);
    asGm();

    expect(await commitImportBatch({ input: { batchId } })).toEqual({ ok: true, data: { batchId } });

    let chunk = 0;
    let result = await job(tx => commitChunk(tx, ORG, batchId, chunk));
    while ((result as { more?: boolean }).more) {
      chunk++;
      result = await job(tx => commitChunk(tx, ORG, batchId, chunk));
    }
    return result;
  }

  async function rollback(batchId: string) {
    asGm();

    expect(await rollbackImportBatch({ input: { batchId } })).toEqual({ ok: true, data: { batchId } });

    return job(tx => rollbackBatch(tx, ORG, batchId));
  }

  const batchState = async (batchId: string) => (await db().select({ status: importBatch.status, counts: importBatch.counts, blockers: importBatch.blockers }).from(importBatch).where(eq(importBatch.id, batchId)))[0]!;
  const rowStates = async (batchId: string) => Object.fromEntries((await db()
    .select({ rowNo: importRow.rowNo, status: importRow.status, errors: importRow.errors, targetId: importRow.targetId })
    .from(importRow)
    .where(eq(importRow.batchId, batchId))
    .orderBy(importRow.rowNo)).map(row => [row.rowNo, { status: row.status, errors: row.errors, target: row.targetId !== null }]));
  const sold = async (night: string) => (await db().select({ sold: roomTypeInventory.sold }).from(roomTypeInventory).innerJoin(roomType, eq(roomType.id, roomTypeInventory.roomTypeId)).where(and(eq(roomType.code, 'DLX'), eq(roomTypeInventory.stayDate, night))))[0]!.sold;

  const reservationFile = () => batchOf('reservations', ['Guest', 'Email', 'In', 'Out', 'Type', 'Room'], [
    ['Sita Sharma', 'sita@example.com', '10/12/2026', '12/12/2026', 'DLX', '101'], // 2: new guest, room 101
    ['Asha Gurung', 'asha@example.com', '14/12/2026', '15/12/2026', 'DLX', ''], // 3: linked to the existing guest
    ['Sita Sharma', 'sita@example.com', '15/12/2026', '16/12/2026', 'DLX', ''], // 4: the guest row 2 created
  ], {
    guest_name: { column: 'Guest' },
    guest_email: { column: 'Email' },
    arrival: { column: 'In', format: 'dmy' },
    departure: { column: 'Out', format: 'dmy' },
    room_type_code: { column: 'Type' },
    room_number: { column: 'Room' },
  });

  it('commits reservations through the reservation service, tagged, and is idempotent on retry', async () => {
    const batchId = await reservationFile();

    expect(await commit(batchId)).toMatchObject({ committed: 3, failed: 0, more: false });
    expect(await batchState(batchId)).toMatchObject({ status: 'committed', counts: { valid: 3, committed: 3, linked: 0, failed: 0 } });
    expect(await rowStates(batchId)).toEqual({
      2: { status: 'committed', errors: null, target: true },
      3: { status: 'committed', errors: null, target: true },
      4: { status: 'committed', errors: null, target: true },
    });

    const imported = await db().select({ source: reservation.source, guestId: reservation.guestId, importBatchId: reservation.importBatchId }).from(reservation).where(eq(reservation.importBatchId, batchId));

    expect(imported).toHaveLength(3);
    expect(imported.every(r => r.source === 'import')).toBe(true);
    expect(new Set(imported.map(r => r.guestId)).size).toBe(2);
    expect(await db().select({ id: guest.id }).from(guest).where(eq(guest.importBatchId, batchId))).toHaveLength(1);
    expect(await sold('2026-12-10')).toBe(1);
    expect(await db().select({ id: roomAssignment.id }).from(roomAssignment).innerJoin(reservation, eq(reservation.id, roomAssignment.reservationId)).where(eq(reservation.importBatchId, batchId))).toHaveLength(1);

    // A redelivered or retried chunk finds nothing left to do
    await job(async (tx) => {
      await tx.update(importBatch).set({ status: 'committing' }).where(eq(importBatch.id, batchId));
    });

    expect(await job(tx => commitChunk(tx, ORG, batchId, 0))).toMatchObject({ committed: 0, failed: 0, more: false });
    expect(await db().select({ id: reservation.id }).from(reservation).where(eq(reservation.importBatchId, batchId))).toHaveLength(3);
    expect(await db().select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.action, 'reservation.create'))).toHaveLength(3);
  });

  it('marks a row the service refuses at commit, and goes on with the rest', async () => {
    const batchId = await reservationFile();
    await check(batchId);
    // Between the check and the commit, the last DLX room on the 15th is sold
    await job(tx => tx.update(roomTypeInventory).set({ sold: 2 }).where(eq(roomTypeInventory.stayDate, '2026-12-15')));
    asGm();
    await commitImportBatch({ input: { batchId } });

    expect(await job(tx => commitChunk(tx, ORG, batchId, 0))).toMatchObject({ committed: 2, failed: 1 });
    expect((await rowStates(batchId))[4]).toEqual({ status: 'invalid', errors: { room_type_code: 'no_availability' }, target: false });
    expect(await batchState(batchId)).toMatchObject({ status: 'committed', counts: { committed: 2, failed: 1 } });
  });

  it('commits in chunks of 200, each queueing the next under its own key', async () => {
    const rows = Array.from({ length: COMMIT_CHUNK + 5 }, (_, i) => [`Guest ${i}`, `g${i}@example.com`]);
    const batchId = await batchOf('guests', ['Name', 'Email'], rows, { full_name: { column: 'Name' }, email: { column: 'Email' } });

    expect(await commit(batchId)).toMatchObject({ chunk: 1, committed: 5, more: false });
    expect(await db().select({ key: outbox.dedupeKey }).from(outbox).where(eq(outbox.topic, 'import.commit')).orderBy(outbox.dedupeKey)).toEqual([{ key: `import:${batchId}:0` }, { key: `import:${batchId}:1` }]);
    expect(await batchState(batchId)).toMatchObject({ status: 'committed', counts: { committed: COMMIT_CHUNK + 5 } });
  }, 60_000);

  it('rolls reservations back when untouched: nights back on sale, holds, folios and new guests gone', async () => {
    const batchId = await reservationFile();
    await commit(batchId);
    const ids = (await db().select({ id: reservation.id }).from(reservation).where(eq(reservation.importBatchId, batchId))).map(r => r.id);

    expect(await rollback(batchId)).toMatchObject({ reservations: 3, guests: 1 });
    expect(await batchState(batchId)).toMatchObject({ status: 'rolled_back', blockers: null, counts: { rolledBack: 3 } });
    expect(Object.values(await rowStates(batchId)).every(row => row.status === 'rolled_back')).toBe(true);
    expect(await db().select({ id: reservation.id }).from(reservation).where(eq(reservation.importBatchId, batchId))).toEqual([]);
    expect(await db().select({ night: reservationNight.stayDate }).from(reservationNight).where(eq(reservationNight.reservationId, ids[0]!))).toEqual([]);
    expect(await db().select({ id: folio.id }).from(folio).where(eq(folio.reservationId, ids[0]!))).toEqual([]);
    expect(await db().select({ id: guest.id }).from(guest).where(eq(guest.importBatchId, batchId))).toEqual([]);
    // The hotel's own booking and guest are untouched; the imported nights are back on sale
    expect(await sold('2026-12-10')).toBe(0);
    expect(await sold('2026-12-15')).toBe(0);
    expect(await sold('2026-12-20')).toBe(1);
    expect(await db().select({ id: guest.id }).from(guest).where(eq(guest.email, 'asha@example.com'))).toHaveLength(1);
  });

  it('refuses the rollback once an imported reservation is checked in, and lists it', async () => {
    const batchId = await reservationFile();
    await commit(batchId);
    const [first] = await db().select({ id: reservation.id, no: reservation.confirmationNo }).from(reservation).innerJoin(importRow, eq(importRow.targetId, reservation.id)).where(and(eq(importRow.batchId, batchId), eq(importRow.rowNo, 2)));
    await job(tx => tx.update(reservation).set({ status: 'checked_in', checkedInAt: new Date() }).where(eq(reservation.id, first!.id)));

    expect(await rollback(batchId)).toEqual({ batchId, blocked: 1 });
    expect(await batchState(batchId)).toMatchObject({
      status: 'committed',
      blockers: [{ kind: 'reservation', id: first!.id, label: first!.no, reason: 'stay_started', rowNo: 2 }],
    });
    expect(await db().select({ id: reservation.id }).from(reservation).where(eq(reservation.importBatchId, batchId))).toHaveLength(3);
    expect(await sold('2026-12-10')).toBe(1);
  });

  it('rolls rooms back with the room types they created, and keeps the hotel\'s inventory right', async () => {
    const batchId = await batchOf('rooms', ['Room', 'Type', 'Type name'], [
      ['103', 'DLX', ''],
      ['201', 'STE', 'Suite'],
    ], { room_number: { column: 'Room' }, room_type_code: { column: 'Type' }, room_type_name: { column: 'Type name' } });

    expect(await commit(batchId)).toMatchObject({ committed: 2 });

    const physical = async () => (await db().select({ physical: roomTypeInventory.physical }).from(roomTypeInventory).innerJoin(roomType, eq(roomType.id, roomTypeInventory.roomTypeId)).where(and(eq(roomType.code, 'DLX'), eq(roomTypeInventory.stayDate, TODAY))))[0]!.physical;

    expect(await physical()).toBe(3);
    expect(await db().select({ id: roomQr.roomId }).from(roomQr)).toHaveLength(4);

    expect(await rollback(batchId)).toMatchObject({ rooms: 2, roomTypes: 1 });
    expect(await physical()).toBe(2);
    expect(await db().select({ code: roomType.code }).from(roomType)).toEqual([{ code: 'DLX' }]);
    expect(await db().select({ id: roomQr.roomId }).from(roomQr)).toHaveLength(2);
  });

  it('rolls a menu back, and refuses once an imported item is on a kitchen order', async () => {
    const batchId = await batchOf('menu_items', ['Category', 'Item', 'Charge', 'Price'], [
      ['Snacks', 'Sekuwa', 'FOOD', '450.50'],
      ['mains', 'Dal bhat', 'FOOD', '600'],
    ], { category: { column: 'Category' }, name: { column: 'Item' }, charge_code: { column: 'Charge' }, price: { column: 'Price' } });

    expect(await commit(batchId)).toMatchObject({ committed: 2 });
    expect(await db().select({ name: menuItem.name, price: menuItem.priceMinor }).from(menuItem).where(eq(menuItem.importBatchId, batchId)).orderBy(menuItem.name)).toEqual([
      { name: 'Dal bhat', price: 600_00n },
      { name: 'Sekuwa', price: 450_50n },
    ]);
    expect(await db().select({ name: menuCategory.name }).from(menuCategory).where(eq(menuCategory.importBatchId, batchId))).toEqual([{ name: 'Snacks' }]);

    // A kitchen order for the imported Sekuwa
    await job(async (tx) => {
      const [stay] = await tx.select({ id: reservation.id }).from(reservation).where(eq(reservation.confirmationNo, 'KTM-1'));
      const [r101] = await tx.select({ id: room.id }).from(room).where(eq(room.number, '101'));
      const [item] = await tx.select({ id: menuItem.id, chargeCodeId: menuItem.chargeCodeId }).from(menuItem).where(eq(menuItem.name, 'Sekuwa'));
      const [order] = await tx.insert(kitchenOrder).values({ orgId: ORG, propertyId: kathmandu, businessDate: TODAY, kotNo: 1, roomId: r101!.id, reservationId: stay!.id, source: 'staff', guestName: 'Asha', placedBy: 'user_gm' }).returning({ id: kitchenOrder.id });
      await tx.insert(kitchenOrderItem).values({ orgId: ORG, propertyId: kathmandu, orderId: order!.id, menuItemId: item!.id, name: 'Sekuwa', chargeCodeId: item!.chargeCodeId, unitPriceMinor: 450_50n, currency: 'NPR', quantity: 1 });
    });

    expect(await rollback(batchId)).toEqual({ batchId, blocked: 1 });
    expect((await batchState(batchId)).blockers).toEqual([expect.objectContaining({ kind: 'menu_item', label: 'Sekuwa', reason: 'item_ordered', rowNo: 2 })]);
    expect(await db().select({ id: menuItem.id }).from(menuItem).where(eq(menuItem.importBatchId, batchId))).toHaveLength(2);
  });

  it('rolls an untouched menu back: items, then only the categories the batch created', async () => {
    const batchId = await batchOf('menu_items', ['Category', 'Item', 'Charge', 'Price'], [
      ['Snacks', 'Sekuwa', 'FOOD', '450.50'],
      ['Mains', 'Dal bhat', 'FOOD', '600'],
    ], { category: { column: 'Category' }, name: { column: 'Item' }, charge_code: { column: 'Charge' }, price: { column: 'Price' } });
    await commit(batchId);

    expect(await rollback(batchId)).toMatchObject({ items: 2, categories: 1 });
    expect(await db().select({ name: menuCategory.name }).from(menuCategory)).toEqual([{ name: 'Mains' }]);
    expect(await db().select({ name: menuItem.name }).from(menuItem)).toEqual([{ name: 'Momo' }]);
  });

  it('never lets the app delete rows an import didn\'t create', async () => {
    await expect(job(tx => tx.delete(menuItem).where(eq(menuItem.code, 'MOMO')).returning({ id: menuItem.id }))).resolves.toEqual([]);
    await expect(job(tx => tx.delete(guest).returning({ id: guest.id }))).resolves.toEqual([]);
    expect(await db().select({ id: menuItem.id }).from(menuItem)).toHaveLength(1);
  });

  it('refuses a commit without permission to create the records, and a rollback of a batch not committed', async () => {
    const batchId = await reservationFile();
    await check(batchId);
    h.session = { userId: 'user_fd', orgId: ORG, orgRole: 'org:member' };
    await systemTransaction(db(), async (tx) => {
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_fd', clerkRole: 'org:member', status: 'active', clerkMembershipId: 'm_fd', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: kathmandu, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' });
    });

    expect(await commitImportBatch({ input: { batchId } })).toMatchObject({ ok: false });

    asGm();

    expect(await rollbackImportBatch({ input: { batchId } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });
});
