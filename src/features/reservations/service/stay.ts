import type { ChangeDepartureData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, gte, sql } from 'drizzle-orm';
import { availabilityIn } from '@/features/rates';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { MAX_STAY_NIGHTS } from '../model';
import { reservation, reservationNight } from '../schema';
import { adjustInventory, fullNights, lockReservation } from './change';
import { assignRoom, followStay, holdsOn, lockRoom, reservationHolds, roomConflict } from './rooms';
import 'server-only';

// The stay itself (PRD FR-8.2, FR-8.4, FR-8.5, ARCHITECTURE §7.1): check-in, check-out, and changing the
// departure of a guest in the house. The front desk feature wraps check-in and check-out with the
// registration, the folio guard and the room's housekeeping status; this file owns status, nights,
// inventory and room holds, like the rest of the reservation services.

type Audit = (entry: AuditEntry) => Promise<void>;
type Locked = Awaited<ReturnType<typeof lockReservation>>;

const later = (a: string, b: string) => (a > b ? a : b);
const total = (nights: { amountMinor: bigint }[]) => nights.reduce((sum, n) => sum + n.amountMinor, 0n);
/** Housekeeping statuses a guest can be given a room in without an override (FR-8.2). */
const READY = new Set(['clean', 'inspected']);

function requireStatus(row: Locked['row'], status: 'confirmed' | 'checked_in') {
  if (row.status !== status) {
    throw new DomainError('CONFLICT', status === 'confirmed' ? 'Only a confirmed reservation can be checked in.' : 'Only a guest in the house can do this.', { fieldErrors: { status: [row.status] } });
  }
}

/**
 * Ends the stay at `departure` (earlier than now): releases the later nights to inventory, drops their
 * unposted prices and trims the room holds. Nights before the business date are never touched.
 */
async function shorten(ctx: TenantContext, tx: DbExecutor, current: Locked, departure: string) {
  const { row, nights } = current;
  const dropped = nights.map(n => n.night).filter(night => night >= departure);
  await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: [], release: dropped }]);
  await tx.delete(reservationNight).where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, row.id), gte(reservationNight.stayDate, departure)));
  await followStay(tx, ctx, row.id, { start: row.arrival, end: row.departure }, { start: row.arrival, end: departure });
  return nights.filter(n => n.night < departure);
}

export type CheckInStayData = {
  id: string;
  version: number;
  /** The room to put the guest in; null keeps the one assigned. */
  roomId: string | null;
  /** Check in to a room that isn't clean or inspected, or is out of service (`hk.update_status`). */
  roomNotReady: { reason: string } | null;
};

/**
 * Checks a confirmed arrival of the business date in (FR-8.2). The guest needs a room on the first night:
 * the one assigned, or `roomId` (assigned now, for the whole stay). The room must be clean or inspected
 * and in service, unless someone who may set housekeeping status overrides it with a reason.
 */
export async function checkInStay(ctx: TenantContext, tx: DbExecutor, input: CheckInStayData, audit: Audit) {
  const { row } = await lockReservation(tx, ctx, input.id, input.version);
  requireStatus(row, 'confirmed');
  if (row.arrival !== ctx.businessDate) {
    throw new DomainError('CONFLICT', row.arrival > ctx.businessDate ? 'The guest arrives later: change the arrival first.' : 'The arrival day has passed.', {
      fieldErrors: { arrival: [row.arrival > ctx.businessDate ? 'not_yet' : 'passed'], date: [row.arrival] },
    });
  }
  const firstNight = { start: row.arrival, end: addDays(row.arrival, 1) };
  const holding = async () => (await reservationHolds(tx, ctx, row.id)).find(h => h.startDate <= row.arrival && h.endDate > row.arrival);
  let hold = await holding();
  if (input.roomId && hold?.roomId !== input.roomId) {
    await assignRoom(ctx, tx, { reservationId: row.id, roomId: input.roomId, from: row.arrival }, audit);
    hold = await holding();
  }
  if (!hold) {
    throw new DomainError('CONFLICT', 'Assign a room before checking the guest in.', { fieldErrors: { roomId: ['required'] } });
  }
  const target = await lockRoom(tx, ctx, hold.roomId);
  const { hkStatus } = target;
  const outOfService = (await holdsOn(tx, ctx, target.id, firstNight, { includeOutOfService: true })).some(h => h.blockType === 'out_of_service');
  const ready = READY.has(hkStatus) && !outOfService;
  if (!ready && !input.roomNotReady) {
    throw new DomainError('CONFLICT', `Room ${target.number} isn't ready for a guest.`, {
      fieldErrors: { roomId: ['not_ready'], hkStatus: [hkStatus], ...(outOfService && { outOfService: ['true'] }) },
    });
  }
  if (!ready && !can(ctx, 'hk.update_status')) {
    throw new DomainError('FORBIDDEN', 'You can\'t check a guest into a room that isn\'t ready.', { fieldErrors: { roomNotReady: ['forbidden'] } });
  }

  const [updated] = await tx
    .update(reservation)
    .set({ status: 'checked_in', checkedInAt: sql`now()`, version: sql`${reservation.version} + 1` })
    .where(eq(reservation.id, row.id))
    .returning({ version: reservation.version });
  await audit({
    action: 'reservation.check_in',
    entityType: 'reservation',
    entityId: row.id,
    before: { status: row.status },
    after: { status: 'checked_in', room: target.number, ...(!ready && { roomNotReady: { hkStatus, outOfService } }) },
    reason: ready ? undefined : input.roomNotReady!.reason,
  });
  return { id: row.id, version: updated!.version, guestId: row.guestId, roomId: target.id, roomNumber: target.number };
}

/**
 * Checks a guest out (FR-8.4, FR-8.5). Before the departure day it is an early check-out: the stay ends
 * on the business date, releasing the later nights, rooms and prices; on the arrival day the first night
 * stays sold, since the room was used. Returns the room the guest leaves, for housekeeping.
 */
export async function checkOutStay(ctx: TenantContext, tx: DbExecutor, input: { id: string; version: number }, audit: Audit) {
  const current = await lockReservation(tx, ctx, input.id, input.version);
  const { row } = current;
  requireStatus(row, 'checked_in');
  const departure = row.departure > ctx.businessDate ? later(ctx.businessDate, addDays(row.arrival, 1)) : row.departure;
  const early = departure < row.departure;
  if (early) {
    await shorten(ctx, tx, current, departure);
  }
  const left = (await reservationHolds(tx, ctx, row.id)).at(-1);
  const [updated] = await tx
    .update(reservation)
    .set({ status: 'checked_out', checkedOutAt: sql`now()`, departure, version: sql`${reservation.version} + 1` })
    .where(eq(reservation.id, row.id))
    .returning({ version: reservation.version });
  await audit({
    action: 'reservation.check_out',
    entityType: 'reservation',
    entityId: row.id,
    before: { status: row.status, departure: row.departure },
    after: { status: 'checked_out', departure, ...(early && { early: true }) },
  });
  return { id: row.id, version: updated!.version, roomId: left?.roomId ?? null, early, departure };
}

/**
 * Moves the departure of a guest in the house (FR-8.5): earlier releases nights from the new departure on;
 * later sells the extra nights at the plan's price for them and keeps the guest in their room, so it is
 * refused (ROOM_CONFLICT) when that room is taken. An extension ignores length-of-stay and arrival or
 * departure restrictions (the stay already began) but not stop-sell or a missing price.
 */
export async function changeDeparture(ctx: TenantContext, tx: DbExecutor, input: ChangeDepartureData, audit: Audit) {
  const current = await lockReservation(tx, ctx, input.id, input.version);
  const { row, nights } = current;
  requireStatus(row, 'checked_in');
  if (input.departure <= ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'A guest leaving today checks out instead.', { fieldErrors: { departure: ['past'], date: [ctx.businessDate] } });
  }
  if (daysBetween(row.arrival, input.departure) > MAX_STAY_NIGHTS) {
    throw new DomainError('VALIDATION_ERROR', `A stay is at most ${MAX_STAY_NIGHTS} nights.`, { fieldErrors: { departure: ['too_long'] } });
  }
  if (input.departure === row.departure) {
    await audit({ action: 'reservation.change_departure', entityType: 'reservation', entityId: row.id, reason: 'unchanged' });
    return { id: row.id, version: row.version, changed: false };
  }

  let after = nights;
  if (input.departure < row.departure) {
    after = await shorten(ctx, tx, current, input.departure);
  } else {
    if (row.departure < ctx.businessDate) {
      throw new DomainError('CONFLICT', 'This stay should have ended already: check the guest out first.', { fieldErrors: { departure: ['overstay'] } });
    }
    const extra = { start: row.departure, end: input.departure };
    const last = (await reservationHolds(tx, ctx, row.id)).at(-1);
    if (last && last.endDate === row.departure) {
      await lockRoom(tx, ctx, last.roomId);
      const holders = await holdsOn(tx, ctx, last.roomId, extra, { exceptReservation: row.id });
      if (holders.length > 0) {
        throw roomConflict(holders);
      }
    }
    const found = await availabilityIn(tx, ctx, { arrival: extra.start, departure: extra.end, adults: row.adults, children: row.children }, { roomTypeId: row.roomTypeId, ratePlanId: row.ratePlanId });
    if (!found.ok) {
      throw new DomainError('VALIDATION_ERROR', 'The stay ends beyond the sellable horizon.', { fieldErrors: { departure: ['beyond_horizon'], date: [found.date] } });
    }
    const plan = found.types[0]?.plans[0];
    if (!plan) {
      throw new DomainError('CONFLICT', 'This rate plan is not for sale any more.', { fieldErrors: { ratePlanId: ['unavailable'] } });
    }
    const blocking = plan.quote.ok ? [] : plan.quote.problems.filter(p => p.reason === 'stop_sell' || p.reason === 'no_price');
    if (blocking.length > 0) {
      throw new DomainError('CONFLICT', 'This rate plan can\'t be sold for the extra nights.', { fieldErrors: { ratePlanId: ['restricted'], reasons: [...new Set(blocking.map(p => p.reason))] } });
    }
    const added = Array.from({ length: daysBetween(extra.start, extra.end) }, (_, i) => addDays(extra.start, i));
    const full = await fullNights(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: added }]);
    if (full.length > 0) {
      throw new DomainError('NO_AVAILABILITY', 'Some of the extra nights are sold out.', { fieldErrors: { roomTypeId: ['sold_out'], nights: full } });
    }
    await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: added, release: [] }]);
    const quoted = new Map(plan.quote.nights.map(n => [n.night, n.totalMinor]));
    const priced = added.map(night => ({ night, amountMinor: quoted.get(night) ?? 0n, quotedMinor: quoted.get(night) ?? 0n }));
    await tx.insert(reservationNight).values(priced.map(n => ({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      reservationId: row.id,
      stayDate: n.night,
      ratePlanId: row.ratePlanId,
      amountMinor: n.amountMinor,
      quotedMinor: n.quotedMinor,
      currency: ctx.currency,
    })));
    await followStay(tx, ctx, row.id, { start: row.arrival, end: row.departure }, { start: row.arrival, end: input.departure });
    after = [...nights, ...priced];
  }

  const [updated] = await tx
    .update(reservation)
    .set({ departure: input.departure, version: sql`${reservation.version} + 1` })
    .where(eq(reservation.id, row.id))
    .returning({ version: reservation.version });
  await audit({
    action: 'reservation.change_departure',
    entityType: 'reservation',
    entityId: row.id,
    before: { departure: row.departure, total: toDecimalString(total(nights), ctx.currency) },
    after: { departure: input.departure, total: toDecimalString(total(after), ctx.currency) },
  });
  return { id: row.id, version: updated!.version, changed: true };
}
