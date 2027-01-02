import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { DbExecutor } from '@/server/db';
import { and, asc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { cashCountOn, waitingExpenses } from '@/features/payables';
import { folio, folioPosting, guest, kitchenOrder, orgMember, paymentIntent, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { nightAuditAck } from '../schema';
import 'server-only';

// Night audit pre-checks (FR-14.1, ARCHITECTURE §7.3, Unit 4.9): what is still open on the business date
// before the audit runs. Read-only. Each item is resolved where it lives (the reservation, the house
// account) or acknowledged here, which leaves it to the audit: an arrival acknowledged becomes a no-show.

type Scope = { orgId: string; propertyId: string };
export type PrecheckName = 'arrival' | 'departure' | 'house_folio' | 'payment_intent' | 'kitchen_order' | 'expense_waiting' | 'cash_count';
export const PRECHECK_NAMES: readonly PrecheckName[] = ['arrival', 'departure', 'house_folio', 'payment_intent', 'kitchen_order', 'expense_waiting', 'cash_count'];

type Acknowledgement = { by: string; at: string; note: string | null };
type Base = { id: string; acknowledged: Acknowledgement | null };
type ArrivalItem = Base & { confirmationNo: string; guest: string; arrival: string; roomType: string; guarantee: string };
type DepartureItem = Base & { confirmationNo: string; guest: string; departure: string; room: string | null; balanceMinor: string };
type HouseFolioItem = Base & { payee: string; balanceMinor: string };
type IntentItem = Base & { provider: string; amountMinor: string; createdAt: string; folioId: string; reservationId: string | null; confirmationNo: string | null; payee: string };
/** A room-service order not yet delivered or cancelled (Unit 5.7): it isn't billed until delivered. */
type KitchenOrderItem = Base & { kotNo: number; businessDate: string; room: string; guest: string; status: 'placed' | 'preparing' | 'ready'; reservationId: string };
/** An expense above the limit no manager has decided (Unit 15.3): acknowledged, it keeps waiting. */
type ExpenseWaitingItem = Base & { description: string | null; payee: string | null; category: string; totalMinor: string; businessDate: string };
/** The drawer not counted today (Unit 15.3): one item, whose id is the property's. */
type CashCountItem = Base & { businessDate: string };
export type Prechecks = {
  arrival: ArrivalItem[];
  departure: DepartureItem[];
  house_folio: HouseFolioItem[];
  payment_intent: IntentItem[];
  kitchen_order: KitchenOrderItem[];
  expense_waiting: ExpenseWaitingItem[];
  cash_count: CashCountItem[];
};

const guestName = sql<string>`btrim(${guest.firstName} || ' ' || ${guest.lastName})`;

/** Every pre-check's items on a business date, each with its acknowledgement, if any. */
export async function loadPrechecks(tx: DbExecutor, scope: Scope, date: string): Promise<Prechecks> {
  const own = (table: { orgId: AnyPgColumn; propertyId: AnyPgColumn }) => and(eq(table.orgId, scope.orgId), eq(table.propertyId, scope.propertyId));

  // Confirmed and due today or earlier: still not checked in
  const arrivals = await tx
    .select({ id: reservation.id, confirmationNo: reservation.confirmationNo, guest: guestName, arrival: reservation.arrival, roomType: roomType.code, guarantee: reservation.guarantee })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
    .where(and(own(reservation), eq(reservation.status, 'confirmed'), lte(reservation.arrival, date)))
    .orderBy(asc(reservation.arrival), asc(reservation.confirmationNo));

  // In house and due out today or earlier: still not checked out
  const departures = await tx
    .select({ id: reservation.id, confirmationNo: reservation.confirmationNo, guest: guestName, departure: reservation.departure })
    .from(reservation)
    .innerJoin(guest, eq(guest.id, reservation.guestId))
    .where(and(own(reservation), eq(reservation.status, 'checked_in'), lte(reservation.departure, date)))
    .orderBy(asc(reservation.departure), asc(reservation.confirmationNo));
  const departureIds = departures.map(d => d.id);
  const rooms = departureIds.length === 0
    ? []
    : await tx
        .select({ reservationId: roomAssignment.reservationId, number: room.number })
        .from(roomAssignment)
        .innerJoin(room, eq(room.id, roomAssignment.roomId))
        .where(and(inArray(roomAssignment.reservationId, departureIds), isNull(roomAssignment.releasedAt)))
        .orderBy(asc(roomAssignment.startDate));
  const balances = departureIds.length === 0
    ? []
    : await tx
        .select({ reservationId: folio.reservationId, sum: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` })
        .from(folio)
        .leftJoin(folioPosting, eq(folioPosting.folioId, folio.id))
        .where(inArray(folio.reservationId, departureIds))
        .groupBy(folio.reservationId);

  // House accounts left open with money on them
  const houseFolios = await tx
    .select({ id: folio.id, payee: folio.payeeName, balanceMinor: sql<string>`coalesce(sum(${folioPosting.amountMinor}), 0)::text` })
    .from(folio)
    .leftJoin(folioPosting, eq(folioPosting.folioId, folio.id))
    .where(and(own(folio), isNull(folio.reservationId), eq(folio.status, 'open')))
    .groupBy(folio.id, folio.payeeName)
    .having(ne(sql`coalesce(sum(${folioPosting.amountMinor}), 0)`, 0))
    .orderBy(asc(folio.payeeName));

  // Gateway requests a guest may still be paying
  const intents = await tx
    .select({
      id: paymentIntent.id,
      provider: paymentIntent.provider,
      amountMinor: sql<string>`${paymentIntent.amountMinor}::text`,
      createdAt: paymentIntent.createdAt,
      folioId: paymentIntent.folioId,
      reservationId: folio.reservationId,
      confirmationNo: reservation.confirmationNo,
      payee: folio.payeeName,
    })
    .from(paymentIntent)
    .innerJoin(folio, eq(folio.id, paymentIntent.folioId))
    .leftJoin(reservation, eq(reservation.id, folio.reservationId))
    .where(and(own(paymentIntent), inArray(paymentIntent.status, ['created', 'pending'])))
    .orderBy(asc(paymentIntent.createdAt));

  // Room-service orders still with the kitchen or the waiter: unbilled until delivered. Acknowledged, they
  // carry over to the next day and post on the day they are delivered.
  const kitchen = await tx
    .select({ id: kitchenOrder.id, kotNo: kitchenOrder.kotNo, businessDate: kitchenOrder.businessDate, room: room.number, guest: kitchenOrder.guestName, status: kitchenOrder.status, reservationId: kitchenOrder.reservationId })
    .from(kitchenOrder)
    .innerJoin(room, eq(room.id, kitchenOrder.roomId))
    .where(and(own(kitchenOrder), inArray(kitchenOrder.status, ['placed', 'preparing', 'ready'])))
    .orderBy(asc(kitchenOrder.placedAt), asc(kitchenOrder.kotNo));

  // Money out (Unit 15.3): expenses waiting for a manager, and the day's cash count
  const expensesWaiting = await waitingExpenses(tx, scope);
  const counted = await cashCountOn(tx, scope, date);

  const acks = await tx
    .select({ check: nightAuditAck.check, itemId: nightAuditAck.itemId, note: nightAuditAck.note, by: sql<string>`coalesce(${orgMember.displayName}, ${nightAuditAck.acknowledgedBy})`, at: nightAuditAck.acknowledgedAt })
    .from(nightAuditAck)
    .leftJoin(orgMember, and(eq(orgMember.orgId, nightAuditAck.orgId), eq(orgMember.userId, nightAuditAck.acknowledgedBy)))
    .where(and(own(nightAuditAck), eq(nightAuditAck.businessDate, date)));
  const ackOf = (check: PrecheckName, id: string): Acknowledgement | null => {
    const found = acks.find(a => a.check === check && a.itemId === id);
    return found ? { by: found.by, at: found.at.toISOString(), note: found.note } : null;
  };

  return {
    arrival: arrivals.map(a => ({ ...a, acknowledged: ackOf('arrival', a.id) })),
    departure: departures.map(d => ({
      ...d,
      room: rooms.find(r => r.reservationId === d.id)?.number ?? null,
      balanceMinor: balances.find(b => b.reservationId === d.id)?.sum ?? '0',
      acknowledged: ackOf('departure', d.id),
    })),
    house_folio: houseFolios.map(f => ({ ...f, acknowledged: ackOf('house_folio', f.id) })),
    payment_intent: intents.map(i => ({ ...i, createdAt: i.createdAt.toISOString(), acknowledged: ackOf('payment_intent', i.id) })),
    kitchen_order: kitchen.map(k => ({ ...k, status: k.status as KitchenOrderItem['status'], acknowledged: ackOf('kitchen_order', k.id) })),
    expense_waiting: expensesWaiting.map(e => ({ ...e, acknowledged: ackOf('expense_waiting', e.id) })),
    cash_count: counted ? [] : [{ id: scope.propertyId, businessDate: date, acknowledged: ackOf('cash_count', scope.propertyId) }],
  };
}

/** How many items no one has resolved or acknowledged; the audit may start at zero (Unit 4.10). */
export const outstanding = (checks: Prechecks) => PRECHECK_NAMES.reduce((sum, name) => sum + checks[name].filter(item => !item.acknowledged).length, 0);
