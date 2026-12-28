import type { CheckError, CheckWarning, ImportMapping, RowProblem } from '../fields';
import type { ImportEntity } from '../model';
import type { DbExecutor } from '@/server/db';
import { and, asc, eq, gt, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { groupCountry } from '@/features/tenancy';
import { chargeCode, guest, menuCategory, menuItem, property, ratePlan, room, roomAssignment, roomType, roomTypeInventory } from '@/models/Schema';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { mapRow } from '../fields';
import { importBatch, importRow } from '../schema';
import 'server-only';

// Staging validation (FR-15.3, ARCHITECTURE §7.2, Unit 6.3): the `import.validate` job maps every staged row
// through the batch's mapping, then checks it against the rest of the file and the hotel's data, without
// writing anything but the rows' verdicts: duplicates, references (room types, rate plans, rooms, charge
// codes, existing guests) and, for reservations, an availability dry run in file order. A row with an
// error won't be imported; a warning (the guest already exists) doesn't stop it.

/** A row being checked. `errors` and `warnings` hold one problem per field, the first found. */
type Checked = {
  rowNo: number;
  values: Record<string, unknown>;
  errors: Record<string, RowProblem>;
  warnings: Record<string, CheckWarning>;
};

type Scope = { orgId: string; propertyId: string | null; businessDate: string };

/** Row verdicts written per statement. */
const WRITE_CHUNK = 500;
/** Keys looked up per `in (…)` list. */
const LOOKUP_CHUNK = 1_000;

const MAX_STAY_NIGHTS = 30;

const ok = (row: Checked) => Object.keys(row.errors).length === 0;

/** Records an error on a field unless it has one already (a cell that couldn't be read says so first). */
function flag(row: Checked, field: string, code: CheckError) {
  row.errors[field] ??= code;
}

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const int = (value: unknown) => (typeof value === 'number' ? value : null);

function chunks<T>(list: readonly T[], size = LOOKUP_CHUNK) {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    out.push(list.slice(i, i + size));
  }
  return out;
}

/** Existing guests of the group by email and by phone, for the keys the file holds. */
async function guestsByContact(tx: DbExecutor, orgId: string, emails: string[], phones: string[]) {
  const byEmail = new Map<string, string>();
  const byPhone = new Map<string, string>();
  for (const [part, kind] of [...chunks(emails).map(list => [list, 'email'] as const), ...chunks(phones).map(list => [list, 'phone'] as const)]) {
    const found = await tx
      .select({ id: guest.id, email: guest.email, phone: guest.phone })
      .from(guest)
      .where(and(eq(guest.orgId, orgId), kind === 'email' ? inArray(sql`lower(${guest.email})`, part) : inArray(guest.phone, part)));
    for (const match of found) {
      if (match.email) {
        byEmail.set(match.email.toLowerCase(), match.id);
      }
      if (match.phone) {
        byPhone.set(match.phone, match.id);
      }
    }
  }
  return { byEmail, byPhone };
}

/**
 * Links rows to guests: an email or phone already on a guest profile, or on an earlier row of the file,
 * means the same person. Returns how many rows will create a guest and how many reuse one.
 */
async function matchGuests(tx: DbExecutor, scope: Scope, rows: Checked[], fields: { email: string; phone: string }) {
  const emails = [...new Set(rows.map(row => text(row.values[fields.email])).filter(v => v !== null))];
  const phones = [...new Set(rows.map(row => text(row.values[fields.phone])).filter(v => v !== null))];
  const { byEmail, byPhone } = await guestsByContact(tx, scope.orgId, emails, phones);
  const seenEmail = new Set<string>();
  const seenPhone = new Set<string>();
  let newGuests = 0;
  let linkedGuests = 0;
  for (const row of rows) {
    const email = text(row.values[fields.email]);
    const phone = text(row.values[fields.phone]);
    const field = email ? fields.email : fields.phone;
    if ((email && byEmail.has(email)) || (phone && byPhone.has(phone))) {
      row.warnings[email && byEmail.has(email) ? fields.email : fields.phone] = 'existing_guest';
    } else if ((email && seenEmail.has(email)) || (phone && seenPhone.has(phone))) {
      row.warnings[field] = 'duplicate_guest_in_file';
    }
    if (email) {
      seenEmail.add(email);
    }
    if (phone) {
      seenPhone.add(phone);
    }
    if (ok(row)) {
      if (Object.keys(row.warnings).length > 0) {
        linkedGuests++;
      } else {
        newGuests++;
      }
    }
  }
  return { newGuests, linkedGuests };
}

/**
 * Rooms: a number already at the property or earlier in the file is refused. A room type is matched by
 * code; an unknown code with a name is a type the import creates (occupancy from the first row naming it,
 * with defaults), and every row of it must describe it the same way.
 */
async function checkRooms(tx: DbExecutor, scope: Scope, rows: Checked[]) {
  const types = new Map((await tx
    .select({ code: roomType.code, isActive: roomType.isActive })
    .from(roomType)
    .where(and(eq(roomType.orgId, scope.orgId), eq(roomType.propertyId, scope.propertyId!)))).map(type => [type.code, type]));
  const numbers = new Set((await tx
    .select({ number: room.number })
    .from(room)
    .where(and(eq(room.orgId, scope.orgId), eq(room.propertyId, scope.propertyId!)))).map(r => r.number));
  const seen = new Set<string>();
  const created = new Map<string, string>();
  for (const row of rows) {
    const v = row.values;
    const number = text(v.room_number);
    if (number) {
      if (numbers.has(number)) {
        flag(row, 'room_number', 'room_exists');
      } else if (seen.has(number)) {
        flag(row, 'room_number', 'duplicate_in_file');
      }
      seen.add(number);
    }
    const code = text(v.room_type_code);
    if (!code) {
      continue;
    }
    const existing = types.get(code);
    if (existing) {
      if (!existing.isActive) {
        flag(row, 'room_type_code', 'unknown_room_type');
      }
      continue;
    }
    const name = text(v.room_type_name);
    if (!name) {
      if (!created.has(code)) {
        flag(row, 'room_type_code', 'unknown_room_type');
      }
      continue;
    }
    const max = int(v.max_occupancy) ?? Math.max(int(v.base_occupancy) ?? 2, 2);
    const spec = {
      name,
      base: int(v.base_occupancy) ?? Math.min(2, max),
      max,
      adults: int(v.max_adults) ?? max,
      children: int(v.max_children) ?? 0,
    };
    if (spec.base > spec.max) {
      flag(row, 'base_occupancy', 'occupancy');
    }
    if (spec.adults > spec.max) {
      flag(row, 'max_adults', 'occupancy');
    }
    if (spec.children > spec.max - 1) {
      flag(row, 'max_children', 'occupancy');
    }
    const key = JSON.stringify(spec);
    const prior = created.get(code);
    if (prior && prior !== key) {
      flag(row, 'room_type_name', 'room_type_conflict');
    } else if (!prior && ok(row)) {
      created.set(code, key);
    }
  }
  const newRoomTypes = new Set(rows.filter(row => ok(row) && created.has(text(row.values.room_type_code) ?? '')).map(row => row.values.room_type_code)).size;
  return { newRoomTypes };
}

/**
 * Reservations: future stays only, within the sellable horizon and the 30-night limit; room type, rate
 * plan (the property's first active one when the file has none) and room by code; then, in file order,
 * an availability dry run: each night of the stay must have a room of its type left after the rows above
 * it, and a named room must be free of other stays and blocks, in the hotel and in the file.
 */
async function checkReservations(tx: DbExecutor, scope: Scope, rows: Checked[], mapping: ImportMapping) {
  const propertyId = scope.propertyId!;
  const types = new Map((await tx
    .select({ id: roomType.id, code: roomType.code, maxOccupancy: roomType.maxOccupancy, maxAdults: roomType.maxAdults, maxChildren: roomType.maxChildren })
    .from(roomType)
    .where(and(eq(roomType.orgId, scope.orgId), eq(roomType.propertyId, propertyId), eq(roomType.isActive, true)))).map(type => [type.code, type]));
  const plans = await tx
    .select({ id: ratePlan.id, code: ratePlan.code })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, scope.orgId), eq(ratePlan.propertyId, propertyId), eq(ratePlan.isActive, true)))
    .orderBy(asc(ratePlan.sort), asc(ratePlan.code));
  const planByCode = new Map(plans.map(plan => [plan.code, plan]));
  const rooms = new Map((await tx
    .select({ id: room.id, number: room.number, roomTypeId: room.roomTypeId })
    .from(room)
    .where(and(eq(room.orgId, scope.orgId), eq(room.propertyId, propertyId), eq(room.isActive, true)))).map(r => [r.number, r]));
  const lastNight = horizonEnd(scope.businessDate);
  const refs = new Set<string>();
  const endField = mapping.departure ? 'departure' : 'nights';

  for (const row of rows) {
    const v = row.values;
    const arrival = text(v.arrival);
    const nights = int(v.nights);
    const departure = text(v.departure) ?? (arrival && nights ? addDays(arrival, nights) : null);
    v.departure = departure;
    if (arrival && arrival < scope.businessDate) {
      flag(row, 'arrival', 'past_arrival');
    }
    if (arrival && departure) {
      if (departure <= arrival) {
        flag(row, endField, 'departure_before_arrival');
      } else if (daysBetween(arrival, departure) > MAX_STAY_NIGHTS) {
        flag(row, endField, 'stay_too_long');
      } else if (addDays(departure, -1) > lastNight) {
        flag(row, endField, 'beyond_horizon');
      }
    }
    const type = types.get(text(v.room_type_code) ?? '');
    if (text(v.room_type_code) && !type) {
      flag(row, 'room_type_code', 'unknown_room_type');
    }
    const planCode = text(v.rate_plan_code);
    const plan = planCode ? planByCode.get(planCode) : plans[0];
    if (!plan) {
      flag(row, 'rate_plan_code', planCode ? 'unknown_rate_plan' : 'no_rate_plan');
    }
    v.rate_plan_code = plan?.code ?? planCode;
    const adults = int(v.adults) ?? 1;
    const children = int(v.children) ?? 0;
    if (type && (adults > type.maxAdults || children > type.maxChildren || adults + children > type.maxOccupancy)) {
      flag(row, mapping.adults ? 'adults' : 'room_type_code', 'occupancy');
    }
    const number = text(v.room_number);
    if (number) {
      const target = rooms.get(number);
      if (!target) {
        flag(row, 'room_number', 'unknown_room');
      } else if (type && target.roomTypeId !== type.id) {
        flag(row, 'room_number', 'room_type_mismatch');
      }
    }
    const ref = text(v.external_ref);
    if (ref) {
      if (refs.has(ref)) {
        flag(row, 'external_ref', 'duplicate_in_file');
      }
      refs.add(ref);
    }
  }

  // The dry run, over the rows still standing
  const candidates = rows.filter(ok);
  if (candidates.length > 0) {
    const from = candidates.map(row => row.values.arrival as string).reduce((a, b) => (a < b ? a : b));
    const to = candidates.map(row => row.values.departure as string).reduce((a, b) => (a > b ? a : b));
    const typeIds = [...new Set(candidates.map(row => types.get(row.values.room_type_code as string)!.id))];
    const left = new Map<string, number>();
    for (const night of await tx
      .select({ roomTypeId: roomTypeInventory.roomTypeId, night: roomTypeInventory.stayDate, physical: roomTypeInventory.physical, outOfOrder: roomTypeInventory.outOfOrder, sold: roomTypeInventory.sold, allowance: roomTypeInventory.overbookAllowance, stopSell: roomTypeInventory.stopSell })
      .from(roomTypeInventory)
      .where(and(eq(roomTypeInventory.orgId, scope.orgId), inArray(roomTypeInventory.roomTypeId, typeIds), sql`${roomTypeInventory.stayDate} >= ${from}`, lt(roomTypeInventory.stayDate, to)))) {
      left.set(`${night.roomTypeId}|${night.night}`, night.stopSell ? 0 : night.physical - night.outOfOrder + night.allowance - night.sold);
    }
    const roomIds = [...new Set(candidates.map(row => rooms.get(text(row.values.room_number) ?? '')?.id).filter(id => id !== undefined))];
    const taken = new Map<string, { start: string; end: string }[]>();
    const stays = roomIds.length === 0
      ? []
      : await tx
          .select({ roomId: roomAssignment.roomId, start: roomAssignment.startDate, end: roomAssignment.endDate })
          .from(roomAssignment)
          .where(and(eq(roomAssignment.orgId, scope.orgId), inArray(roomAssignment.roomId, roomIds), lt(roomAssignment.startDate, to), gt(roomAssignment.endDate, from)));
    for (const stay of stays) {
      taken.set(stay.roomId, [...taken.get(stay.roomId) ?? [], stay]);
    }
    const inFile = new Map<string, { start: string; end: string }[]>();
    const overlaps = (list: { start: string; end: string }[] | undefined, start: string, end: string) => list?.some(s => s.start < end && start < s.end) ?? false;

    for (const row of candidates) {
      const arrival = row.values.arrival as string;
      const departure = row.values.departure as string;
      const typeId = types.get(row.values.room_type_code as string)!.id;
      const keys = Array.from({ length: daysBetween(arrival, departure) }, (_, i) => `${typeId}|${addDays(arrival, i)}`);
      const target = rooms.get(text(row.values.room_number) ?? '');
      if (target && overlaps(taken.get(target.id), arrival, departure)) {
        flag(row, 'room_number', 'room_taken');
      } else if (target && overlaps(inFile.get(target.id), arrival, departure)) {
        flag(row, 'room_number', 'room_overlap');
      } else if (keys.some(key => (left.get(key) ?? 0) < 1)) {
        flag(row, 'room_type_code', 'no_availability');
      }
      if (!ok(row)) {
        continue;
      }
      for (const key of keys) {
        left.set(key, left.get(key)! - 1);
      }
      if (target) {
        inFile.set(target.id, [...inFile.get(target.id) ?? [], { start: arrival, end: departure }]);
      }
    }
  }
  return matchGuests(tx, scope, rows, { email: 'guest_email', phone: 'guest_phone' });
}

/**
 * Menu items: the charge code must be an active one of category `fnb`; an item code may appear once in the
 * file and not already at the property. Categories are matched by name, any case; the rest are created.
 */
async function checkMenuItems(tx: DbExecutor, scope: Scope, rows: Checked[]) {
  const propertyId = scope.propertyId!;
  const codes = new Map((await tx
    .select({ code: chargeCode.code, category: chargeCode.category, isActive: chargeCode.isActive })
    .from(chargeCode)
    .where(and(eq(chargeCode.orgId, scope.orgId), eq(chargeCode.propertyId, propertyId)))).map(c => [c.code, c]));
  const itemCodes = new Set((await tx
    .select({ code: menuItem.code })
    .from(menuItem)
    .where(and(eq(menuItem.orgId, scope.orgId), eq(menuItem.propertyId, propertyId), isNotNull(menuItem.code)))).map(item => item.code!));
  const categories = new Set((await tx
    .select({ name: sql<string>`lower(${menuCategory.name})` })
    .from(menuCategory)
    .where(and(eq(menuCategory.orgId, scope.orgId), eq(menuCategory.propertyId, propertyId)))).map(c => c.name));
  const seen = new Set<string>();
  for (const row of rows) {
    const charge = text(row.values.charge_code);
    if (charge) {
      const found = codes.get(charge);
      if (!found || !found.isActive) {
        flag(row, 'charge_code', 'unknown_charge_code');
      } else if (found.category !== 'fnb') {
        flag(row, 'charge_code', 'not_fnb');
      }
    }
    const code = text(row.values.code);
    if (code) {
      if (itemCodes.has(code)) {
        flag(row, 'code', 'code_exists');
      } else if (seen.has(code)) {
        flag(row, 'code', 'duplicate_in_file');
      }
      seen.add(code);
    }
  }
  const newCategories = new Set(rows.filter(ok).map(row => (row.values.category as string).toLowerCase()).filter(name => !categories.has(name))).size;
  return { newCategories };
}

const CHECKS: Record<ImportEntity, (tx: DbExecutor, scope: Scope, rows: Checked[], mapping: ImportMapping) => Promise<Record<string, number>>> = {
  rooms: checkRooms,
  guests: (tx, scope, rows) => matchGuests(tx, scope, rows, { email: 'email', phone: 'phone' }),
  reservations: checkReservations,
  menu_items: checkMenuItems,
};

const json = (value: Record<string, unknown>) => (Object.keys(value).length === 0 ? null : JSON.stringify(value));

/**
 * `import.validate` job: checks every staged row of a batch in the job's transaction (a retry starts over)
 * and records each row's verdict, then the batch's counts, and marks it `validated`.
 */
export async function validateBatch(tx: DbExecutor, orgId: string, batchId: string) {
  const [batch] = await tx
    .select()
    .from(importBatch)
    .where(and(eq(importBatch.orgId, orgId), eq(importBatch.id, batchId)))
    .for('update');
  if (!batch || batch.status !== 'validating' || !batch.mapping) {
    return { batchId, skipped: batch?.status ?? 'missing' };
  }
  const [place] = batch.propertyId
    ? await tx.select({ currency: property.currency, businessDate: property.currentBusinessDate, country: property.country }).from(property).where(and(eq(property.orgId, orgId), eq(property.id, batch.propertyId)))
    : [];
  const importPlace = { currency: place?.currency ?? null, country: place ? place.country : await groupCountry(tx, orgId) };
  const scope: Scope = { orgId, propertyId: batch.propertyId, businessDate: place?.businessDate ?? '' };
  const mapping = batch.mapping as ImportMapping;
  const columns = batch.columns ?? [];
  const staged = await tx
    .select({ rowNo: importRow.rowNo, raw: importRow.raw })
    .from(importRow)
    .where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId)))
    .orderBy(asc(importRow.rowNo));
  const rows: Checked[] = staged.map((row) => {
    const mapped = mapRow(batch.entity, mapping, columns, row.raw, importPlace);
    return { rowNo: row.rowNo, values: mapped.values, errors: { ...mapped.errors }, warnings: {} };
  });
  const extra = await CHECKS[batch.entity](tx, scope, rows, mapping);

  for (const part of chunks(rows, WRITE_CHUNK)) {
    const values = part.map(row => sql`(${row.rowNo}::int, ${ok(row) ? 'valid' : 'invalid'}::text, ${JSON.stringify(row.values)}::text, ${json(row.errors)}::text, ${json(row.warnings)}::text)`);
    await tx.execute(sql`
      update ${importRow} as r
      set status = v.status::import_row_status, mapped = v.mapped::jsonb, errors = v.errors::jsonb, warnings = v.warnings::jsonb
      from (values ${sql.join(values, sql`, `)}) as v(row_no, status, mapped, errors, warnings)
      where r.org_id = ${orgId} and r.batch_id = ${batchId}::uuid and r.row_no = v.row_no`);
  }
  const valid = rows.filter(ok);
  const counts = {
    rows: rows.length,
    skippedEmpty: batch.counts.skippedEmpty ?? 0,
    valid: valid.length,
    invalid: rows.length - valid.length,
    warnings: valid.filter(row => Object.keys(row.warnings).length > 0).length,
    ...extra,
  };
  await tx.update(importBatch).set({ status: 'validated', counts, updatedAt: new Date() }).where(eq(importBatch.id, batchId));
  return { batchId, ...counts };
}

/** A batch's staged rows back to unchecked, when it is mapped again (Unit 6.2) or checked again. */
export async function resetRows(tx: DbExecutor, orgId: string, batchId: string) {
  await tx
    .update(importRow)
    .set({ status: 'pending', mapped: null, errors: null, warnings: null })
    .where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId), or(sql`${importRow.status} <> 'pending'`, isNotNull(importRow.errors))));
}
