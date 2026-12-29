import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { sql } from 'drizzle-orm';
import { removeReservationFolios, reservationsWithFolioActivity } from '@/features/folio';
import { adjustInventory } from './inventory';
import 'server-only';

// Rolling back a reservations import (Unit 6.4, ARCHITECTURE §7.2, FR-15.5). A reservation goes only while
// it is still a plain future booking: confirmed, never checked in, nothing on its folio, no kitchen order.
// Its nights go back on sale, then its room holds, nights, folio windows and the reservation are deleted.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** The batch's reservations that have been used since the import, each with why. Locks them all. */
export async function importedReservationsInUse(tx: DbExecutor, ctx: TenantContext, batchId: string) {
  const rows = rowsOf<{ id: string; label: string; status: string; ordered: boolean }>(await tx.execute(sql`
    select v.id, v.confirmation_no as label, v.status,
      exists (select 1 from kitchen_order k where k.org_id = v.org_id and k.reservation_id = v.id)
        or exists (select 1 from registration g where g.org_id = v.org_id and g.reservation_id = v.id) as ordered
    from reservation v
    where v.org_id = ${ctx.orgId} and v.property_id = ${ctx.propertyId}::uuid and v.import_batch_id = ${batchId}::uuid
    order by v.confirmation_no
    for update of v`));
  const billed = new Set(await reservationsWithFolioActivity(tx, ctx.orgId, rows.map(row => row.id)));
  return rows.flatMap((row) => {
    const reason = row.status !== 'confirmed'
      ? (row.status === 'cancelled' || row.status === 'no_show' ? 'stay_ended' : 'stay_started')
      : billed.has(row.id) ? 'stay_billed' : row.ordered ? 'stay_ordered' : null;
    return reason ? [{ kind: 'reservation', id: row.id, label: row.label, reason }] : [];
  });
}

/** Deletes the batch's reservations and gives their nights back. Call after importedReservationsInUse found nothing. */
export async function removeImportedReservations(ctx: TenantContext, tx: DbExecutor, batchId: string, audit: Audit) {
  const nights = rowsOf<{ id: string; roomTypeId: string; night: string }>(await tx.execute(sql`
    select v.id, v.room_type_id as "roomTypeId", n.stay_date::text as night
    from reservation v join reservation_night n on n.org_id = v.org_id and n.reservation_id = v.id
    where v.org_id = ${ctx.orgId} and v.property_id = ${ctx.propertyId}::uuid and v.import_batch_id = ${batchId}::uuid`));
  const byType = new Map<string, string[]>();
  for (const n of nights) {
    byType.set(n.roomTypeId, [...byType.get(n.roomTypeId) ?? [], n.night]);
  }
  // A type's night released once per reservation holding it: adjustInventory takes a list of nights, so release in rounds
  const rounds = new Map<string, Map<string, number>>();
  for (const [typeId, list] of byType) {
    const counted = new Map<string, number>();
    for (const night of list) {
      counted.set(night, (counted.get(night) ?? 0) + 1);
    }
    rounds.set(typeId, counted);
  }
  while ([...rounds.values()].some(counted => counted.size > 0)) {
    const changes = [...rounds].map(([roomTypeId, counted]) => {
      const release = [...counted.keys()];
      for (const night of release) {
        const left = counted.get(night)! - 1;
        if (left === 0) {
          counted.delete(night);
        } else {
          counted.set(night, left);
        }
      }
      return { roomTypeId, sell: [], release };
    });
    await adjustInventory(tx, ctx, changes);
  }

  const ids = [...new Set(nights.map(n => n.id))];
  const all = rowsOf<{ id: string }>(await tx.execute(sql`
    select id from reservation where org_id = ${ctx.orgId} and property_id = ${ctx.propertyId}::uuid and import_batch_id = ${batchId}::uuid`)).map(r => r.id);
  if (all.length > 0) {
    const list = sql.join(all.map(id => sql`${id}::uuid`), sql`, `);
    await tx.execute(sql`delete from room_assignment where org_id = ${ctx.orgId} and reservation_id in (${list})`);
    await tx.execute(sql`delete from reservation_night where org_id = ${ctx.orgId} and reservation_id in (${list})`);
    await removeReservationFolios(tx, ctx.orgId, all);
    await tx.execute(sql`delete from reservation where org_id = ${ctx.orgId} and id in (${list})`);
  }
  await audit({ action: 'import.rollback.reservations', entityType: 'import_batch', entityId: batchId, after: { reservations: all.length, nightsReleased: nights.length } });
  return { reservations: all.length, released: ids.length };
}
