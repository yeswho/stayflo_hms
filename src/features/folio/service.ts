import type { DbExecutor } from '@/server/db';
import { folio } from './schema';
import 'server-only';

/** Opens window 1 of a new reservation, billed to the guest (ARCHITECTURE §7.1). Postings arrive in Unit 4.2. */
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

/**
 * What the guest still owes on a reservation's folios, in minor units (check-out guard, FR-8.4). There are
 * no postings before Unit 4.2, so every balance is zero; Unit 4.2 sums charges minus payments here.
 */
export async function reservationBalance(_tx: DbExecutor, _scope: { orgId: string; propertyId: string }, _reservationId: string): Promise<bigint> {
  return 0n;
}
