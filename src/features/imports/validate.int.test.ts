import type { TestDb } from '@tests/support/db';
import type { ImportMapping } from './fields';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, chargeCode, guest, importBatch, importRow, menuCategory, menuItem, organization, orgMember, outbox, property, propertyMember, ratePlan, reservation, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { saveImportMapping, validateImport } from './actions';
import { importProblemRows, importReport } from './queries';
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

describe('staging validation (Unit 6.3)', () => {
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

  const verdicts = async (batchId: string) => Object.fromEntries((await db()
    .select({ rowNo: importRow.rowNo, status: importRow.status, errors: importRow.errors, warnings: importRow.warnings })
    .from(importRow)
    .where(eq(importRow.batchId, batchId))
    .orderBy(importRow.rowNo)).map(row => [row.rowNo, { status: row.status, errors: row.errors, warnings: row.warnings }]));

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

  it('checks reservations: bad dates, unknown room type, the past, overlaps in the file and in the hotel, and availability in file order', async () => {
    const columns = ['Guest', 'Email', 'In', 'Out', 'Type', 'Room', 'Ref'];
    const batchId = await batchOf('reservations', columns, [
      ['Sita Sharma', '', '10/12/2026', '12/12/2026', 'DLX', '101', 'B-1'], // 2: fine
      ['Asha Gurung', 'ASHA@example.com', '10/12/2026', '11/12/2026', 'dlx', '', 'B-2'], // 3: fine, an existing guest; takes the last room on the 10th
      ['Ram Thapa', '', '31/02/2026', '03/03/2026', 'DLX', '', 'B-3'], // 4: no such date
      ['Gita Rai', '', '15/12/2026', '16/12/2026', 'XYZ', '', 'B-4'], // 5: no such room type
      ['Hari KC', '', '01/12/2026', '03/12/2026', 'DLX', '', 'B-5'], // 6: arrived already
      ['Maya Lama', '', '11/12/2026', '13/12/2026', 'DLX', '101', 'B-6'], // 7: room 101 is the file's from 10 to 12
      ['Bina Shah', '', '10/12/2026', '11/12/2026', 'DLX', '', 'B-7'], // 8: nothing left on the 10th
      ['Kiran Joshi', '', '21/12/2026', '23/12/2026', 'DLX', '102', 'B-8'], // 9: room 102 is booked 20–22
      ['Nima Sherpa', '', '14/12/2026', '13/12/2026', 'DLX', '', 'B-1'], // 10: ends before it starts, and B-1 again
    ], {
      guest_name: { column: 'Guest' },
      guest_email: { column: 'Email' },
      arrival: { column: 'In', format: 'dmy' },
      departure: { column: 'Out', format: 'dmy' },
      room_type_code: { column: 'Type' },
      room_number: { column: 'Room' },
      external_ref: { column: 'Ref' },
    });

    expect(await check(batchId)).toMatchObject({ rows: 9, valid: 2, invalid: 7, warnings: 1, newGuests: 1, linkedGuests: 1 });
    expect(await verdicts(batchId)).toEqual({
      2: { status: 'valid', errors: null, warnings: null },
      3: { status: 'valid', errors: null, warnings: { guest_email: 'existing_guest' } },
      4: { status: 'invalid', errors: { arrival: 'bad_date' }, warnings: null },
      5: { status: 'invalid', errors: { room_type_code: 'unknown_room_type' }, warnings: null },
      6: { status: 'invalid', errors: { arrival: 'past_arrival' }, warnings: null },
      7: { status: 'invalid', errors: { room_number: 'room_overlap' }, warnings: null },
      8: { status: 'invalid', errors: { room_type_code: 'no_availability' }, warnings: null },
      9: { status: 'invalid', errors: { room_number: 'room_taken' }, warnings: null },
      10: { status: 'invalid', errors: { departure: 'departure_before_arrival', external_ref: 'duplicate_in_file' }, warnings: null },
    });

    // What the commit will write: AD dates, the default rate plan, the split name
    const [first] = await db().select({ mapped: importRow.mapped }).from(importRow).where(and(eq(importRow.batchId, batchId), eq(importRow.rowNo, 2)));

    expect(first!.mapped).toMatchObject({ arrival: '2026-12-10', departure: '2026-12-12', rate_plan_code: 'BAR', room_type_code: 'DLX', guest_first_name: 'Sita', guest_last_name: 'Sharma' });
    expect((await db().select().from(importBatch).where(eq(importBatch.id, batchId)))[0]).toMatchObject({ status: 'validated' });
  });

  it('checks menu items: unknown and non-F&B charge codes, duplicate codes, prices with too many decimals', async () => {
    const batchId = await batchOf('menu_items', ['Item', 'Category', 'Account', 'Price', 'Code'], [
      ['Chicken momo', 'Mains', 'FOOD', '450.50', 'MOMO-C'], // 2: fine
      ['Masala tea', 'drinks', 'BEV', '80', 'TEA'], // 3: fine, a new category
      ['Lassi', 'Drinks', 'XYZ', '150', 'LASSI'], // 4: no such charge code
      ['Room tray', 'Mains', 'ROOM', '200', 'TRAY'], // 5: a room charge, not food and beverage
      ['Veg momo', 'Mains', 'FOOD', '380', 'MOMO-C'], // 6: same code as row 2
      ['Buff momo', 'Mains', 'FOOD', '400', 'MOMO'], // 7: the property has this code already
      ['Sekuwa', 'Starters', 'FOOD', '12.345', ''], // 8: three decimals for NPR
    ], { name: { column: 'Item' }, category: { column: 'Category' }, charge_code: { column: 'Account' }, price: { column: 'Price' }, code: { column: 'Code' } });

    expect(await check(batchId)).toMatchObject({ rows: 7, valid: 2, invalid: 5, warnings: 0, newCategories: 1 });
    expect(await verdicts(batchId)).toMatchObject({
      2: { status: 'valid', errors: null },
      3: { status: 'valid', errors: null },
      4: { errors: { charge_code: 'unknown_charge_code' } },
      5: { errors: { charge_code: 'not_fnb' } },
      6: { errors: { code: 'duplicate_in_file' } },
      7: { errors: { code: 'code_exists' } },
      8: { errors: { price: 'price_decimals' } },
    });

    // The report pages by filter; the problems file has every row that won't be imported
    const { requireOrgContext } = await import('@/server/tenant');
    const ctx = await requireOrgContext();

    expect(await importReport(ctx, batchId, 'invalid', 1)).toMatchObject({ total: 5, pages: 1, first: 1, rows: [{ rowNo: 4, errors: { charge_code: 'unknown_charge_code' } }, {}, {}, {}, {}] });
    expect(await importReport(ctx, batchId, 'warnings', 1)).toMatchObject({ total: 0, rows: [] });
    expect((await importReport(ctx, batchId, 'all', 9))?.page).toBe(1);
    expect((await importProblemRows(ctx, batchId))?.rows.map(row => row.rowNo)).toEqual([4, 5, 6, 7, 8]);
  });

  it('checks rooms: numbers taken or repeated, unknown room types, and new ones described the same way', async () => {
    await db().insert(roomType).values({ orgId: ORG, propertyId: kathmandu, code: 'OLD', name: 'Old', baseOccupancy: 1, maxOccupancy: 1, maxAdults: 1, isActive: false });
    const batchId = await batchOf('rooms', ['Room', 'Type', 'Type name', 'Max'], [
      ['201', 'DLX', '', ''], // 2: an existing type
      ['201', 'DLX', '', ''], // 3: 201 again
      ['101', 'DLX', '', ''], // 4: the property has 101
      ['301', 'STE', 'Suite', '4'], // 5: a new type
      ['302', 'STE', '', ''], // 6: the new type, as described above
      ['303', 'STE', 'Suites', '4'], // 7: described differently
      ['401', 'FAM', '', ''], // 8: unknown, and nothing to create it from
      ['402', 'OLD', '', ''], // 9: an inactive type
    ], { room_number: { column: 'Room' }, room_type_code: { column: 'Type' }, room_type_name: { column: 'Type name' }, max_occupancy: { column: 'Max' } });

    expect(await check(batchId)).toMatchObject({ valid: 3, invalid: 5, newRoomTypes: 1 });
    expect(await verdicts(batchId)).toMatchObject({
      2: { status: 'valid' },
      3: { errors: { room_number: 'duplicate_in_file' } },
      4: { errors: { room_number: 'room_exists' } },
      5: { status: 'valid' },
      6: { status: 'valid' },
      7: { errors: { room_type_name: 'room_type_conflict' } },
      8: { errors: { room_type_code: 'unknown_room_type' } },
      9: { errors: { room_type_code: 'unknown_room_type' } },
    });
  });

  it('links guests to profiles by email or phone, and repeats in the file to their first row', async () => {
    const batchId = await batchOf('guests', ['Name', 'Email', 'Mobile'], [
      ['Asha Gurung', '', '984-1000001'], // the existing guest, by phone
      ['Sita Sharma', 'sita@example.com', ''],
      ['Sita S.', 'Sita@Example.com', ''], // row 3 again
      ['', 'nobody@example.com', ''], // no name
    ], { full_name: { column: 'Name' }, email: { column: 'Email' }, phone: { column: 'Mobile' } });

    expect(await check(batchId)).toMatchObject({ valid: 3, invalid: 1, warnings: 2, newGuests: 1, linkedGuests: 2 });
    expect(await verdicts(batchId)).toMatchObject({
      2: { status: 'valid', warnings: { phone: 'existing_guest' } },
      3: { status: 'valid', warnings: null },
      4: { status: 'valid', warnings: { email: 'duplicate_guest_in_file' } },
      5: { status: 'invalid', errors: { full_name: 'required' } },
    });
  });

  it('queues the check once mapped; re-mapping clears the verdicts', async () => {
    const batchId = await batchOf('menu_items', ['Item', 'Category', 'Account', 'Price'], [['Momo', 'Mains', 'FOOD', '12.345']], {});
    await db().update(importBatch).set({ mapping: null }).where(eq(importBatch.id, batchId));
    asGm();

    expect(await validateImport({ input: { batchId } })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { batchId: ['unmapped'] } } });

    const mapping = { name: { column: 'Item' }, category: { column: 'Category' }, charge_code: { column: 'Account' }, price: { column: 'Price' } };
    await saveImportMapping({ input: { batchId, mapping, templateId: null } });
    await check(batchId);

    expect(await db().select({ topic: outbox.topic, payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'import.validate'))).toEqual([{ topic: 'import.validate', payload: { batchId } }]);
    expect((await db().select().from(auditLog).where(eq(auditLog.action, 'import.validate')))[0]).toMatchObject({ actorUserId: 'user_gm', entityId: batchId });
    expect((await verdicts(batchId))[2]).toMatchObject({ status: 'invalid' });

    // A redelivered job leaves the checked batch alone
    expect(await tenantTransaction(db(), { orgId: ORG }, tx => validateBatch(tx, ORG, batchId))).toEqual({ batchId, skipped: 'validated' });

    await saveImportMapping({ input: { batchId, mapping: { ...mapping, price: { column: 'Item' } }, templateId: null } });

    expect(await verdicts(batchId)).toEqual({ 2: { status: 'pending', errors: null, warnings: null } });
    expect((await db().select().from(importBatch).where(eq(importBatch.id, batchId)))[0]).toMatchObject({ status: 'parsed', counts: { rows: 1, skippedEmpty: 1 } });
  });
});
