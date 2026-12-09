import type { DbExecutor } from '@/server/db';
import { and, eq } from 'drizzle-orm';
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
