import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { sql } from 'drizzle-orm';
import { recomputePhysical } from './inventory';
import 'server-only';

// Rolling back a rooms import (Unit 6.4, ARCHITECTURE §7.2). Only rows the batch created go, and only while
// nothing has used them since: a room that was ever held, cleaned, ordered from or repaired stays, and so
// does a room type with bookings, rates or rooms of its own. The DELETE policies (migration 0074) let the app
// delete imported rows and nothing else.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/** What a rollback would lose: an imported room or room type that something else uses now. */
export type ImportedInUse = { kind: string; id: string; label: string; reason: string };

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

export async function importedRoomsInUse(tx: DbExecutor, scope: Scope, batchId: string): Promise<ImportedInUse[]> {
  const rooms = rowsOf<{ id: string; label: string }>(await tx.execute(sql`
    select r.id, r.number as label from room r
    where r.org_id = ${scope.orgId} and r.property_id = ${scope.propertyId}::uuid and r.import_batch_id = ${batchId}::uuid
      and (exists (select 1 from room_assignment a where a.org_id = r.org_id and a.room_id = r.id)
        or exists (select 1 from hk_task h where h.org_id = r.org_id and h.room_id = r.id)
        or exists (select 1 from maintenance_ticket m where m.org_id = r.org_id and m.room_id = r.id)
        or exists (select 1 from kitchen_order k where k.org_id = r.org_id and k.room_id = r.id)
        or exists (select 1 from room_status_log l where l.org_id = r.org_id and l.room_id = r.id))
    order by r.number
    for update of r`));
  const types = rowsOf<{ id: string; label: string }>(await tx.execute(sql`
    select t.id, t.code as label from room_type t
    where t.org_id = ${scope.orgId} and t.property_id = ${scope.propertyId}::uuid and t.import_batch_id = ${batchId}::uuid
      and (exists (select 1 from reservation v where v.org_id = t.org_id and v.room_type_id = t.id)
        or exists (select 1 from rate_price p where p.org_id = t.org_id and p.room_type_id = t.id)
        or exists (select 1 from rate_restriction x where x.org_id = t.org_id and x.room_type_id = t.id)
        or exists (select 1 from room o where o.org_id = t.org_id and o.room_type_id = t.id and o.import_batch_id is distinct from t.import_batch_id))
    order by t.code
    for update of t`));
  return [
    ...rooms.map(r => ({ kind: 'room', id: r.id, label: r.label, reason: 'room_in_use' })),
    ...types.map(t => ({ kind: 'room_type', id: t.id, label: t.label, reason: 'room_type_in_use' })),
  ];
}

/**
 * Deletes the batch's rooms (with their QR codes), recounts the rooms of the types that stay, then deletes
 * the batch's room types (with their inventory nights). Call after importedRoomsInUse found nothing, in
 * the same transaction. Throws CONFLICT when fewer rooms would leave a night oversold.
 */
export async function removeImportedRooms(ctx: TenantContext, tx: DbExecutor, batchId: string, audit: Audit) {
  const scope = { orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate };
  const removed = rowsOf<{ id: string; roomTypeId: string }>(await tx.execute(sql`
    select id, room_type_id as "roomTypeId" from room
    where org_id = ${ctx.orgId} and property_id = ${ctx.propertyId}::uuid and import_batch_id = ${batchId}::uuid`));
  const ids = removed.map(r => r.id);
  if (ids.length > 0) {
    const list = sql.join(ids.map(id => sql`${id}::uuid`), sql`, `);
    await tx.execute(sql`delete from room_qr where org_id = ${ctx.orgId} and room_id in (${list})`);
    await tx.execute(sql`delete from room where org_id = ${ctx.orgId} and id in (${list})`);
  }
  const types = rowsOf<{ id: string }>(await tx.execute(sql`
    select id from room_type where org_id = ${ctx.orgId} and property_id = ${ctx.propertyId}::uuid and import_batch_id = ${batchId}::uuid`)).map(t => t.id);
  const kept = [...new Set(removed.map(r => r.roomTypeId))].filter(id => !types.includes(id));
  if (kept.length > 0) {
    await recomputePhysical(tx, scope, kept);
  }
  if (types.length > 0) {
    const list = sql.join(types.map(id => sql`${id}::uuid`), sql`, `);
    await tx.execute(sql`delete from room_type_inventory where org_id = ${ctx.orgId} and room_type_id in (${list})`);
    await tx.execute(sql`delete from room_type where org_id = ${ctx.orgId} and id in (${list})`);
  }
  await audit({ action: 'import.rollback.rooms', entityType: 'import_batch', entityId: batchId, after: { rooms: ids.length, roomTypes: types.length } });
  return { rooms: ids.length, roomTypes: types.length };
}
