import type { DbExecutor } from '@/server/db';
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm';
import { guest, reservation, room, roomAssignment } from '@/models/Schema';
import 'server-only';

// Which stay may order room service (ARCHITECTURE §7.4): a `checked_in` reservation holding a room on the
// property's business date. A guest leaving today still counts until checked out; after a room move the
// old room's assignment has ended, so only the current room matches.

type Scope = { orgId: string; propertyId: string };

export type OrderingStay = { reservationId: string; roomId: string; roomNumber: string; guestName: string };

/** The stay in a room (a scanned QR code) or of a reservation (staff), or null if it can't order today. */
export async function orderingStay(tx: DbExecutor, scope: Scope, businessDate: string, by: { roomId: string } | { reservationId: string }): Promise<OrderingStay | null> {
  const [row] = await tx
    .select({ reservationId: reservation.id, roomId: room.id, roomNumber: room.number, firstName: guest.firstName, lastName: guest.lastName })
    .from(roomAssignment)
    .innerJoin(reservation, and(eq(reservation.orgId, roomAssignment.orgId), eq(reservation.id, roomAssignment.reservationId)))
    .innerJoin(room, and(eq(room.orgId, roomAssignment.orgId), eq(room.id, roomAssignment.roomId)))
    .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
    .where(and(
      eq(roomAssignment.orgId, scope.orgId),
      eq(roomAssignment.propertyId, scope.propertyId),
      'roomId' in by ? eq(roomAssignment.roomId, by.roomId) : eq(roomAssignment.reservationId, by.reservationId),
      isNull(roomAssignment.releasedAt),
      eq(reservation.status, 'checked_in'),
      lte(roomAssignment.startDate, businessDate),
      or(gt(roomAssignment.endDate, businessDate), and(eq(roomAssignment.endDate, businessDate), eq(reservation.departure, businessDate))),
    ))
    .limit(1);
  return row
    ? { reservationId: row.reservationId, roomId: row.roomId, roomNumber: row.roomNumber, guestName: `${row.firstName} ${row.lastName}`.trim() }
    : null;
}
