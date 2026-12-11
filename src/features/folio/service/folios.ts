import type { DbExecutor } from '@/server/db';
import { and, eq, sql } from 'drizzle-orm';
import { folio } from '../schema';
import { balanceOf } from './ledger';
import 'server-only';

/** Opens window 1 of a new reservation, billed to the guest (ARCHITECTURE §7.1). */
export async function openReservationFolio(
  tx: DbExecutor,
  scope: { orgId: string; propertyId: string },
  reservationId: string,
  payeeName: string,
) {
  const [row] = await tx
    .insert(folio)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, reservationId, windowNo: 1, payeeType: 'guest', payeeName })
    .returning({ id: folio.id });
  return row!.id;
}

/** What the guest still owes on a reservation's folios, every window, in minor units (check-out guard, FR-8.4). */
export async function reservationBalance(tx: DbExecutor, scope: { orgId: string; propertyId: string }, reservationId: string): Promise<bigint> {
  const windows = await tx.select({ id: folio.id }).from(folio).where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.reservationId, reservationId)));
  return balanceOf(tx, scope, windows.map(w => w.id));
}

const idList = (ids: string[]) => sql.join(ids.map(id => sql`${id}::uuid`), sql`, `);

/**
 * The reservations whose folios have been used: a posting, a payment or payment request, an invoice, or a
 * routing rule. An import rollback (Unit 6.4) leaves those reservations alone.
 */
export async function reservationsWithFolioActivity(tx: DbExecutor, orgId: string, reservationIds: string[]): Promise<string[]> {
  if (reservationIds.length === 0) {
    return [];
  }
  const result = await tx.execute(sql`
    select distinct f.reservation_id as id from folio f
    where f.org_id = ${orgId} and f.reservation_id in (${idList(reservationIds)})
      and (exists (select 1 from folio_posting p where p.org_id = f.org_id and p.folio_id = f.id)
        or exists (select 1 from payment y where y.org_id = f.org_id and y.folio_id = f.id)
        or exists (select 1 from payment_intent i where i.org_id = f.org_id and i.folio_id = f.id)
        or exists (select 1 from invoice n where n.org_id = f.org_id and n.folio_id = f.id)
        or exists (select 1 from routing_rule r where r.org_id = f.org_id and (r.reservation_id = f.reservation_id or r.target_folio_id = f.id)))`);
  return (result as unknown as { rows: { id: string }[] }).rows.map(row => row.id);
}

/**
 * Deletes the (unused) folio windows of imported reservations being rolled back. The DELETE policy only
 * lets this remove windows of imported reservations; a window with anything on it is held by its FKs.
 */
export async function removeReservationFolios(tx: DbExecutor, orgId: string, reservationIds: string[]) {
  if (reservationIds.length > 0) {
    await tx.execute(sql`delete from folio where org_id = ${orgId} and reservation_id in (${idList(reservationIds)})`);
  }
}
