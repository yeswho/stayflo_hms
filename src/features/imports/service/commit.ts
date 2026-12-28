import type { CheckError } from '../fields';
import type { ImportEntity } from '../model';
import type { ImportActor, ImportBlocker } from '../schema';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { createGuest, ImportedGuestInput, importedGuestsInUse, removeImportedGuests } from '@/features/guests/server';
import { createRoom, CreateRoomInput, createRoomType, CreateRoomTypeInput, importedRoomsInUse, removeImportedRooms } from '@/features/inventory';
import { assignRoom, createReservation, CreateReservationInput, importedReservationsInUse, removeImportedReservations } from '@/features/reservations';
import { createCategory, createItem, CreateMenuCategoryInput, CreateMenuItemInput, importedMenuInUse, removeImportedMenu } from '@/features/restaurant';
import { chargeCode, guest, menuCategory, property, ratePlan, room, roomType } from '@/models/Schema';
import { recordAudit } from '@/server/audit';
import { DomainError, translatePgError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can, canOnProperty } from '@/server/rbac';
import { toDecimalString } from '@/utils/money';
import { IMPORT_FIELDS } from '../fields';
import { importBatch, importRow } from '../schema';
import { mayImport } from './batches';
import 'server-only';

// Committing a checked batch and rolling it back (FR-15.4, FR-15.5, ARCHITECTURE §7.2, Unit 6.4).
//
// Commit: `import.commit` jobs take the batch's valid rows 200 at a time, in file order. Each row goes through
// the owning feature's create service, as the user who started the commit, in its own savepoint: a row the
// service refuses (the room type sold out since the check, say) is marked with why and the rest go on. Every
// created row is tagged with the batch; the staged row records what it became (`target_id`). A chunk queues
// the next one under the key `import:<batch>:<n>`, so a redelivered chunk is dropped and a retried one finds
// its committed rows already done.
//
// Rollback: one `import.rollback` job. Under lock it asks each feature what of the batch has been used
// since; anything means no rollback, and the batch keeps the list. Otherwise the features delete what the
// batch created, newest first, and give reservations' nights back.

type Audit = (entry: AuditEntry) => Promise<void>;

/** Rows committed per job. */
export const COMMIT_CHUNK = 200;

const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const int = (value: unknown) => (typeof value === 'number' ? value : null);

/** The permission each entity's rows need, besides `import.manage`, on the batch's property (or any, for guests). */
function permissionsFor(entity: ImportEntity, mapping: Record<string, unknown>) {
  switch (entity) {
    case 'rooms':
      return ['inventory.manage'] as const;
    case 'guests':
      return ['guest.manage'] as const;
    case 'reservations':
      return [
        'reservation.create',
        'guest.manage',
        ...(mapping.room_number ? ['room.assign'] as const : []),
        ...(mapping.nightly_rate ? ['reservation.override_rate'] as const : []),
      ] as const;
    case 'menu_items':
      return ['menu.manage'] as const;
  }
}

function assertMayRun(ctx: OrgContext, batch: { entity: ImportEntity; propertyId: string | null; mapping: Record<string, unknown> | null }) {
  const mapping = batch.mapping ?? {};
  const missing = permissionsFor(batch.entity, mapping).filter(permission =>
    batch.propertyId ? !canOnProperty(ctx, batch.propertyId, permission) : !can(ctx, permission));
  if (missing.length > 0) {
    throw new DomainError('FORBIDDEN', 'You can\'t create these records yourself, so you can\'t import them.', { fieldErrors: { batchId: ['permission'], permissions: missing } });
  }
  const pii = IMPORT_FIELDS[batch.entity].filter(field => field.pii && mapping[field.key]);
  if (pii.length > 0 && !can(ctx, 'guest.pii.read')) {
    throw new DomainError('FORBIDDEN', 'You can\'t import ID document numbers.', { fieldErrors: Object.fromEntries(pii.map(field => [field.key, ['pii']])) });
  }
}

const actorOf = (ctx: OrgContext): ImportActor => ({
  userId: ctx.userId,
  orgRole: ctx.orgRole,
  impersonatorUserId: ctx.impersonatorUserId,
  grants: ctx.grants.map(grant => ({ propertyId: grant.propertyId, role: grant.role })),
});

async function lockBatch(tx: DbExecutor, orgId: string, batchId: string) {
  const [batch] = await tx
    .select()
    .from(importBatch)
    .where(and(eq(importBatch.orgId, orgId), eq(importBatch.id, batchId)))
    .for('update');
  return batch;
}

/** `import.commit` action: a checked batch with rows ready starts committing. */
export async function startCommit(ctx: OrgContext, tx: DbExecutor, input: { batchId: string }, audit: Audit) {
  const batch = await lockBatch(tx, ctx.orgId, input.batchId);
  if (!batch || !mayImport(ctx, batch.propertyId)) {
    throw new DomainError('NOT_FOUND', 'There is no such import.');
  }
  if (batch.status !== 'validated' || (batch.counts.valid ?? 0) === 0) {
    throw new DomainError('CONFLICT', 'Only a checked import with rows ready can be imported.', { fieldErrors: { batchId: [batch.status === 'validated' ? 'nothing_valid' : batch.status] } });
  }
  assertMayRun(ctx, batch);
  const counts = { ...batch.counts, committed: 0, linked: 0, failed: 0 };
  await tx.update(importBatch).set({ status: 'committing', actor: actorOf(ctx), blockers: null, counts, updatedAt: new Date() }).where(eq(importBatch.id, batch.id));
  await emit(tx, 'import.commit', { batchId: batch.id, chunk: 0 }, { dedupeKey: `import:${batch.id}:0` });
  await audit({ action: 'import.commit', entityType: 'import_batch', entityId: batch.id, before: { status: 'validated' }, after: { status: 'committing', rows: batch.counts.valid } });
  return { batchId: batch.id };
}

/** `import.rollback` action: a committed batch starts rolling back. The job decides whether it can. */
export async function startRollback(ctx: OrgContext, tx: DbExecutor, input: { batchId: string }, audit: Audit) {
  const batch = await lockBatch(tx, ctx.orgId, input.batchId);
  if (!batch || !mayImport(ctx, batch.propertyId)) {
    throw new DomainError('NOT_FOUND', 'There is no such import.');
  }
  if (batch.status !== 'committed') {
    throw new DomainError('CONFLICT', 'Only an imported batch can be rolled back.', { fieldErrors: { batchId: [batch.status] } });
  }
  assertMayRun(ctx, batch);
  await tx.update(importBatch).set({ status: 'rolling_back', actor: actorOf(ctx), blockers: null, updatedAt: new Date() }).where(eq(importBatch.id, batch.id));
  await emit(tx, 'import.rollback', { batchId: batch.id });
  await audit({ action: 'import.rollback', entityType: 'import_batch', entityId: batch.id, before: { status: 'committed' }, after: { status: 'rolling_back' } });
  return { batchId: batch.id };
}

// --- Running as the user ---

type Actors = { org: OrgContext; property: TenantContext | null };

/** The contexts the services run in: the actor the action recorded, on the batch's property at its business date. */
async function actorContexts(tx: DbExecutor, orgId: string, propertyId: string | null, actor: ImportActor): Promise<Actors> {
  const org: OrgContext = {
    scope: 'org',
    orgId,
    userId: actor.userId,
    orgRole: actor.orgRole,
    impersonatorUserId: actor.impersonatorUserId,
    grants: actor.grants as OrgContext['grants'],
    requestId: crypto.randomUUID(),
  };
  if (!propertyId) {
    return { org, property: null };
  }
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, businessDate: property.currentBusinessDate, fiscalCalendar: property.fiscalCalendar, country: property.country })
    .from(property)
    .where(and(eq(property.orgId, orgId), eq(property.id, propertyId)));
  const { scope: _scope, ...rest } = org;
  return {
    org,
    property: {
      ...rest,
      scope: 'property',
      propertyId,
      role: org.grants.find(grant => grant.propertyId === propertyId)?.role ?? null,
      propertySlug: row!.slug,
      propertyName: row!.name,
      timezone: row!.timezone,
      currency: row!.currency,
      businessDate: row!.businessDate,
      fiscalCalendar: row!.fiscalCalendar,
      country: row!.country,
    },
  };
}

// --- Committing rows ---

type Done = { id: string; status: 'committed' | 'skipped'; remember?: () => void };
type Committer = {
  prepare: (tx: DbExecutor, actors: Actors) => Promise<unknown>;
  row: (sp: DbExecutor, actors: Actors, state: any, v: Record<string, unknown>, audit: Audit, batch: { id: string; fileName: string }) => Promise<Done>;
};

const notFound = (field: string) => new DomainError('NOT_FOUND', 'Not found.', { fieldErrors: { [field]: ['not_found'] } });

async function guestByContact(tx: DbExecutor, orgId: string, email: string | null, phone: string | null) {
  if (!email && !phone) {
    return null;
  }
  const [found] = await tx
    .select({ id: guest.id })
    .from(guest)
    .where(and(eq(guest.orgId, orgId), sql`(${email ? sql`lower(${guest.email}) = ${email}` : sql`false`} or ${phone ? sql`${guest.phone} = ${phone}` : sql`false`})`))
    .orderBy(asc(guest.createdAt))
    .limit(1);
  return found?.id ?? null;
}

function guestInput(v: Record<string, unknown>, keys: { first: string; last: string; email: string; phone: string; nationality: string }) {
  return ImportedGuestInput.parse({
    firstName: text(v[keys.first]) ?? '',
    lastName: text(v[keys.last]) ?? '',
    email: text(v[keys.email]) ?? '',
    phone: text(v[keys.phone]) ?? '',
    nationality: text(v[keys.nationality]) ?? '',
    idDocType: text(v.id_doc_type) ?? '',
    dob: text(v.dob) ?? '',
    address: { line: text(v.address_line) ?? '', city: text(v.city) ?? '', country: text(v.address_country) ?? '' },
    company: text(v.company) ?? '',
    notes: text(v.notes) ?? '',
    vip: v.vip === true,
    marketingConsent: v.marketing_consent === true,
    ...(text(v.id_doc_number) && { idDocNumber: v.id_doc_number }),
    ...(text(v.passport_no) && { passportNo: v.passport_no }),
  });
}

const COMMITTERS: Record<ImportEntity, Committer> = {
  rooms: {
    prepare: async (tx, { property: ctx }) => ({
      types: new Map((await tx
        .select({ id: roomType.id, code: roomType.code })
        .from(roomType)
        .where(and(eq(roomType.orgId, ctx!.orgId), eq(roomType.propertyId, ctx!.propertyId), eq(roomType.isActive, true)))).map(t => [t.code, t.id])),
    }),
    row: async (sp, { property }, state: { types: Map<string, string> }, v, audit, batch) => {
      const ctx = property!;
      const code = text(v.room_type_code)!;
      let typeId = state.types.get(code);
      let created = false;
      if (!typeId) {
        const name = text(v.room_type_name);
        if (!name) {
          throw notFound('roomTypeId');
        }
        // The same defaults the check used (validate.ts)
        const max = int(v.max_occupancy) ?? Math.max(int(v.base_occupancy) ?? 2, 2);
        typeId = (await createRoomType(ctx, sp, CreateRoomTypeInput.parse({
          code,
          name,
          baseOccupancy: int(v.base_occupancy) ?? Math.min(2, max),
          maxOccupancy: max,
          maxAdults: int(v.max_adults) ?? max,
          maxChildren: int(v.max_children) ?? 0,
        }), audit, { importBatchId: batch.id })).id;
        created = true;
      }
      const made = await createRoom(ctx, sp, CreateRoomInput.parse({
        number: text(v.room_number),
        floor: text(v.floor),
        roomTypeId: typeId,
        features: Array.isArray(v.features) ? v.features : [],
      }), audit, { importBatchId: batch.id });
      return { id: made.id, status: 'committed', remember: () => created && state.types.set(code, typeId) };
    },
  },
  guests: {
    prepare: async () => null,
    row: async (sp, { org }, _state, v, audit, batch) => {
      const existing = await guestByContact(sp, org.orgId, text(v.email), text(v.phone));
      if (existing) {
        return { id: existing, status: 'skipped' };
      }
      const made = await createGuest(org, sp, guestInput(v, { first: 'first_name', last: 'last_name', email: 'email', phone: 'phone', nationality: 'nationality' }), audit, { importBatchId: batch.id });
      return { id: made.id, status: 'committed' };
    },
  },
  reservations: {
    prepare: async (tx, { property: ctx }) => {
      const scope = (table: typeof roomType | typeof ratePlan | typeof room) => and(eq(table.orgId, ctx!.orgId), eq(table.propertyId, ctx!.propertyId));
      return {
        types: new Map((await tx.select({ id: roomType.id, code: roomType.code }).from(roomType).where(scope(roomType))).map(t => [t.code, t.id])),
        plans: new Map((await tx.select({ id: ratePlan.id, code: ratePlan.code }).from(ratePlan).where(scope(ratePlan))).map(p => [p.code, p.id])),
        rooms: new Map((await tx.select({ id: room.id, number: room.number }).from(room).where(scope(room))).map(r => [r.number, r.id])),
      };
    },
    row: async (sp, { org, property }, state: { types: Map<string, string>; plans: Map<string, string>; rooms: Map<string, string> }, v, audit, batch) => {
      const ctx = property!;
      const roomTypeId = state.types.get(text(v.room_type_code) ?? '');
      const ratePlanId = state.plans.get(text(v.rate_plan_code) ?? '');
      if (!roomTypeId) {
        throw notFound('roomTypeId');
      }
      if (!ratePlanId) {
        throw notFound('ratePlanId');
      }
      const guestId = await guestByContact(sp, ctx.orgId, text(v.guest_email), text(v.guest_phone))
        ?? (await createGuest(org, sp, guestInput(v, { first: 'guest_first_name', last: 'guest_last_name', email: 'guest_email', phone: 'guest_phone', nationality: 'guest_nationality' }), audit, { importBatchId: batch.id })).id;
      const rate = text(v.nightly_rate);
      const made = await createReservation(ctx, sp, CreateReservationInput.parse({
        guestId,
        roomTypeId,
        ratePlanId,
        arrival: v.arrival,
        departure: v.departure,
        adults: int(v.adults) ?? 1,
        children: int(v.children) ?? 0,
        source: 'direct',
        guarantee: 'none',
        specialRequests: text(v.special_requests) ?? '',
        override: rate ? { amount: toDecimalString(BigInt(rate), ctx.currency), reason: `Imported from ${batch.fileName}`.slice(0, 500) } : null,
      }), audit, { batchId: batch.id });
      const number = text(v.room_number);
      if (number) {
        const roomId = state.rooms.get(number);
        if (!roomId) {
          throw notFound('roomId');
        }
        await assignRoom(ctx, sp, { reservationId: made.id, roomId, from: null }, audit);
      }
      return { id: made.id, status: 'committed' };
    },
  },
  menu_items: {
    prepare: async (tx, { property: ctx }) => ({
      categories: new Map((await tx
        .select({ id: menuCategory.id, name: sql<string>`lower(${menuCategory.name})` })
        .from(menuCategory)
        .where(and(eq(menuCategory.orgId, ctx!.orgId), eq(menuCategory.propertyId, ctx!.propertyId)))).map(c => [c.name, c.id])),
      charges: new Map((await tx
        .select({ id: chargeCode.id, code: chargeCode.code })
        .from(chargeCode)
        .where(and(eq(chargeCode.orgId, ctx!.orgId), eq(chargeCode.propertyId, ctx!.propertyId)))).map(c => [c.code, c.id])),
    }),
    row: async (sp, { property }, state: { categories: Map<string, string>; charges: Map<string, string> }, v, audit, batch) => {
      const ctx = property!;
      const name = text(v.category)!;
      const key = name.toLowerCase();
      let categoryId = state.categories.get(key);
      let created = false;
      if (!categoryId) {
        categoryId = (await createCategory(ctx, sp, CreateMenuCategoryInput.parse({ name }), audit, { importBatchId: batch.id })).id;
        created = true;
      }
      const chargeCodeId = state.charges.get(text(v.charge_code) ?? '');
      if (!chargeCodeId) {
        throw notFound('chargeCodeId');
      }
      const made = await createItem(ctx, sp, CreateMenuItemInput.parse({
        categoryId,
        code: text(v.code),
        name: text(v.name),
        nameNe: text(v.name_ne),
        description: text(v.description) ?? '',
        descriptionNe: text(v.description_ne),
        chargeCodeId,
        price: toDecimalString(BigInt(v.price as string), ctx.currency),
        avgPrepMinutes: int(v.avg_prep_minutes) ?? 15,
        isVeg: v.is_veg === true,
      }), audit, { importBatchId: batch.id });
      return { id: made.id, status: 'committed', remember: () => created && state.categories.set(key, categoryId) };
    },
  },
};

// --- Why a row failed ---

/** Service field names → the import field the user mapped. */
const FIELD_OF: Record<ImportEntity, Record<string, string>> = {
  rooms: { number: 'room_number', code: 'room_type_code', roomTypeId: 'room_type_code', inventory: 'room_type_code', name: 'room_type_name', baseOccupancy: 'base_occupancy', maxOccupancy: 'max_occupancy', maxAdults: 'max_adults', maxChildren: 'max_children', floor: 'floor', features: 'features' },
  guests: { firstName: 'first_name', lastName: 'last_name', email: 'email', phone: 'phone', nationality: 'nationality', dob: 'dob', idDocType: 'id_doc_type', idDocNumber: 'id_doc_number', passportNo: 'passport_no', company: 'company', notes: 'notes' },
  reservations: { arrival: 'arrival', departure: 'departure', roomTypeId: 'room_type_code', ratePlanId: 'rate_plan_code', roomId: 'room_number', override: 'nightly_rate', adults: 'adults', children: 'children', firstName: 'guest_first_name', lastName: 'guest_last_name', email: 'guest_email', phone: 'guest_phone', nationality: 'guest_nationality', specialRequests: 'special_requests' },
  menu_items: { name: 'name', code: 'code', chargeCodeId: 'charge_code', categoryId: 'category', price: 'price', nameNe: 'name_ne', description: 'description', descriptionNe: 'description_ne', avgPrepMinutes: 'avg_prep_minutes' },
};

/** A service's refusal as a field and a problem code the report can word. */
function problemOf(entity: ImportEntity, error: unknown): { field: string; code: CheckError } {
  const fields = FIELD_OF[entity];
  if (error instanceof z.ZodError) {
    const key = String(error.issues[0]?.path[0] ?? '');
    return { field: fields[key] ?? '_row', code: 'commit_invalid' };
  }
  const domain = error instanceof DomainError ? error : translatePgError(error);
  if (!domain) {
    return { field: '_row', code: 'commit_failed' };
  }
  const [key, values] = Object.entries(domain.fieldErrors ?? {}).find(([name]) => fields[name.split('.')[0]!]) ?? [];
  const field = key ? fields[key.split('.')[0]!]! : '_row';
  const reason = values?.[0];
  const reasons = domain.fieldErrors?.reasons ?? [];
  if (domain.code === 'NO_AVAILABILITY' || reason === 'sold_out') {
    return { field: field === '_row' ? 'room_type_code' : field, code: 'no_availability' };
  }
  if (domain.code === 'PLAN_LIMIT') {
    return { field: '_row', code: 'plan_limit' };
  }
  if (domain.code === 'ROOM_CONFLICT') {
    return { field: 'room_number', code: 'room_taken' };
  }
  switch (reason) {
    case 'past':
      return { field, code: 'past_arrival' };
    case 'beyond_horizon':
      return { field, code: 'beyond_horizon' };
    case 'restricted':
      return { field, code: reasons.includes('no_price') ? 'no_price' : 'rate_restricted' };
    case 'wrong_type':
      return { field, code: 'room_type_mismatch' };
    case 'taken':
    case 'duplicate':
      return { field, code: field === 'room_number' ? 'room_exists' : field === 'code' ? 'code_exists' : 'duplicate_in_file' };
    case 'not_found':
    case 'inactive':
      return { field, code: field === 'room_type_code' ? 'unknown_room_type' : field === 'rate_plan_code' ? 'unknown_rate_plan' : field === 'room_number' ? 'unknown_room' : field === 'charge_code' ? 'unknown_charge_code' : 'commit_conflict' };
  }
  if (domain.code === 'FORBIDDEN') {
    return { field, code: 'commit_forbidden' };
  }
  return { field, code: domain.code === 'VALIDATION_ERROR' ? 'commit_invalid' : 'commit_conflict' };
}

/**
 * One `import.commit` job: commits up to COMMIT_CHUNK of the batch's valid rows, then queues the next chunk or
 * marks the batch committed. A batch no longer committing is left alone.
 */
export async function commitChunk(tx: DbExecutor, orgId: string, batchId: string, chunk: number) {
  const batch = await lockBatch(tx, orgId, batchId);
  if (!batch || batch.status !== 'committing' || !batch.actor) {
    return { batchId, skipped: batch?.status ?? 'missing' };
  }
  const actors = await actorContexts(tx, orgId, batch.propertyId, batch.actor);
  const actorCtx = actors.property ?? actors.org;
  const auditIn = (executor: DbExecutor): Audit => entry => recordAudit(executor, actorCtx, entry);
  const committer = COMMITTERS[batch.entity];
  const rows = await tx
    .select({ rowNo: importRow.rowNo, mapped: importRow.mapped })
    .from(importRow)
    .where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId), eq(importRow.status, 'valid')))
    .orderBy(asc(importRow.rowNo))
    .limit(COMMIT_CHUNK);
  const state = await committer.prepare(tx, actors);
  const tally = { committed: 0, linked: 0, failed: 0 };

  for (const row of rows) {
    try {
      const done = await tx.transaction(sp => committer.row(sp, actors, state, row.mapped ?? {}, auditIn(sp), { id: batch.id, fileName: batch.fileName }));
      done.remember?.();
      await tx.update(importRow).set({ status: done.status, targetId: done.id }).where(and(eq(importRow.batchId, batchId), eq(importRow.rowNo, row.rowNo)));
      tally[done.status === 'committed' ? 'committed' : 'linked']++;
    } catch (error) {
      const problem = problemOf(batch.entity, error);
      await tx.update(importRow).set({ status: 'invalid', errors: { [problem.field]: problem.code } }).where(and(eq(importRow.batchId, batchId), eq(importRow.rowNo, row.rowNo)));
      tally.failed++;
    }
  }

  const counts = {
    ...batch.counts,
    committed: (batch.counts.committed ?? 0) + tally.committed,
    linked: (batch.counts.linked ?? 0) + tally.linked,
    failed: (batch.counts.failed ?? 0) + tally.failed,
  };
  const more = rows.length === COMMIT_CHUNK;
  await tx.update(importBatch).set({ status: more ? 'committing' : 'committed', counts, updatedAt: new Date() }).where(eq(importBatch.id, batchId));
  if (more) {
    await emit(tx, 'import.commit', { batchId, chunk: chunk + 1 }, { dedupeKey: `import:${batchId}:${chunk + 1}` });
  } else {
    await auditIn(tx)({ action: 'import.committed', entityType: 'import_batch', entityId: batchId, after: { committed: counts.committed, linked: counts.linked, failed: counts.failed } });
  }
  return { batchId, chunk, ...tally, more };
}

// --- Rollback ---

async function findBlockers(tx: DbExecutor, entity: ImportEntity, actors: Actors, batchId: string) {
  switch (entity) {
    case 'rooms':
      return importedRoomsInUse(tx, actors.property!, batchId);
    case 'guests':
      return importedGuestsInUse(tx, actors.org.orgId, batchId);
    case 'reservations':
      return [...await importedReservationsInUse(tx, actors.property!, batchId), ...await importedGuestsInUse(tx, actors.org.orgId, batchId)];
    case 'menu_items':
      return importedMenuInUse(tx, actors.property!, batchId);
  }
}

async function removeAll(sp: DbExecutor, entity: ImportEntity, actors: Actors, batchId: string, audit: Audit) {
  switch (entity) {
    case 'rooms':
      return removeImportedRooms(actors.property!, sp, batchId, audit);
    case 'guests':
      return removeImportedGuests(sp, actors.org.orgId, batchId, audit);
    case 'reservations':
      return { ...await removeImportedReservations(actors.property!, sp, batchId, audit), ...await removeImportedGuests(sp, actors.org.orgId, batchId, audit) };
    case 'menu_items':
      return removeImportedMenu(actors.property!, sp, batchId, audit);
  }
}

/**
 * The `import.rollback` job. What the batch created and something has used since blocks the rollback: the
 * batch goes back to `committed` with the list. Otherwise everything it created is deleted in one go.
 */
export async function rollbackBatch(tx: DbExecutor, orgId: string, batchId: string) {
  const batch = await lockBatch(tx, orgId, batchId);
  if (!batch || batch.status !== 'rolling_back' || !batch.actor) {
    return { batchId, skipped: batch?.status ?? 'missing' };
  }
  const actors = await actorContexts(tx, orgId, batch.propertyId, batch.actor);
  const audit: Audit = entry => recordAudit(tx, actors.property ?? actors.org, entry);
  let found = await findBlockers(tx, batch.entity, actors, batchId);
  let removed: Record<string, number> | null = null;
  if (found.length === 0) {
    try {
      removed = await tx.transaction(sp => removeAll(sp, batch.entity, actors, batchId, entry => recordAudit(sp, actors.property ?? actors.org, entry)));
    } catch (error) {
      // Rooms whose nights are already sold to stays outside the batch; anything else is a bug: retry
      if (!(error instanceof DomainError) || error.code !== 'CONFLICT') {
        throw error;
      }
      found = [{ kind: 'room_type', id: batchId, label: (error.fieldErrors?.nights ?? []).join(', '), reason: 'rooms_sold' }];
    }
  }
  if (removed === null) {
    const ids = found.map(b => b.id);
    const rowNos = new Map((ids.length === 0
      ? []
      : await tx
          .select({ rowNo: importRow.rowNo, targetId: importRow.targetId })
          .from(importRow)
          .where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId), inArray(importRow.targetId, ids)))).map(r => [r.targetId!, r.rowNo]));
    const blockers: ImportBlocker[] = found.map(b => ({ ...b, rowNo: rowNos.get(b.id) ?? null }));
    await tx.update(importBatch).set({ status: 'committed', blockers, updatedAt: new Date() }).where(eq(importBatch.id, batchId));
    await audit({ action: 'import.rollback', outcome: 'denied', entityType: 'import_batch', entityId: batchId, reason: 'in_use', after: { blockers: blockers.length } });
    return { batchId, blocked: blockers.length };
  }
  await tx
    .update(importRow)
    .set({ status: 'rolled_back' })
    .where(and(eq(importRow.orgId, orgId), eq(importRow.batchId, batchId), eq(importRow.status, 'committed')));
  await tx.update(importBatch).set({ status: 'rolled_back', blockers: null, counts: { ...batch.counts, rolledBack: batch.counts.committed ?? 0 }, updatedAt: new Date() }).where(eq(importBatch.id, batchId));
  return { batchId, ...removed };
}
