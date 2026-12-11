import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { sql } from 'drizzle-orm';
import 'server-only';

// Rolling back the guests an import created (Unit 6.4, ARCHITECTURE §7.2): a guests import, or the new
// guests of a reservations import. A guest with a stay that isn't part of the same batch stays. The DELETE
// policy (migration 0074) lets the app delete imported guests and no others.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/** The batch's guests that have a stay outside the batch: they can't be removed with it. */
export async function importedGuestsInUse(tx: DbExecutor, orgId: string, batchId: string) {
  const rows = rowsOf<{ id: string; label: string }>(await tx.execute(sql`
    select g.id, trim(g.first_name || ' ' || g.last_name) as label from guest g
    where g.org_id = ${orgId} and g.import_batch_id = ${batchId}::uuid
      and exists (select 1 from reservation v where v.org_id = g.org_id and v.guest_id = g.id and v.import_batch_id is distinct from g.import_batch_id)
    order by g.last_name, g.first_name
    for update of g`));
  return rows.map(row => ({ kind: 'guest', id: row.id, label: row.label, reason: 'guest_has_stays' }));
}

/** Deletes the batch's guests. Call after its reservations are gone and importedGuestsInUse found nothing. */
export async function removeImportedGuests(tx: DbExecutor, orgId: string, batchId: string, audit: Audit) {
  const removed = rowsOf<{ id: string }>(await tx.execute(sql`
    delete from guest where org_id = ${orgId} and import_batch_id = ${batchId}::uuid returning id`));
  await audit({ action: 'import.rollback.guests', entityType: 'import_batch', entityId: batchId, after: { guests: removed.length } });
  return { guests: removed.length };
}
