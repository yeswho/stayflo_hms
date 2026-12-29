import type { ChangeDepartureData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, gte, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { availabilityIn } from '@/features/rates';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { MAX_STAY_NIGHTS } from '../model';
import { reservation, reservationNight } from '../schema';
import { lockReservation, soldOut } from './change';
import { groupRoomRate } from './groups';
import { adjustInventory, fullNights } from './inventory';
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
  await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: [], release: dropped }], row.groupBlockId);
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

/** The refusals of a new departure that need no lookup: from tomorrow on, and within the longest stay. */
function checkDeparture(ctx: TenantContext, row: Locked['row'], departure: string) {
  requireStatus(row, 'checked_in');
  if (departure <= ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'A guest leaving today checks out instead.', { fieldErrors: { departure: ['past'], date: [ctx.businessDate] } });
  }
  if (daysBetween(row.arrival, departure) > MAX_STAY_NIGHTS) {
    throw new DomainError('VALIDATION_ERROR', `A stay is at most ${MAX_STAY_NIGHTS} nights.`, { fieldErrors: { departure: ['too_long'] } });
  }
}

/**
 * Works out a later departure without writing: the extra nights, the plan's price for each (null where the
 * plan has none) and the stay's current rate, its last night's price. Throws what saving would refuse
 * whatever the price: an overstay, the guest's room taken, the horizon, the plan off sale, stop-sell, a
 * sold-out night. `lock` takes the room's row lock, as saving does; the preview reads without it.
 */
async function planExtension(ctx: TenantContext, tx: DbExecutor, current: Locked, departure: string, lock: boolean) {
  const { row, nights } = current;
  if (row.departure < ctx.businessDate) {
    throw new DomainError('CONFLICT', 'This stay should have ended already: check the guest out first.', { fieldErrors: { departure: ['overstay'] } });
  }
  const extra = { start: row.departure, end: departure };
  const last = (await reservationHolds(tx, ctx, row.id)).at(-1);
  if (last && last.endDate === row.departure) {
    if (lock) {
      await lockRoom(tx, ctx, last.roomId);
    }
    const holders = await holdsOn(tx, ctx, last.roomId, extra, { exceptReservation: row.id });
    if (holders.length > 0) {
      throw roomConflict(holders);
    }
  }
  const added = Array.from({ length: daysBetween(extra.start, extra.end) }, (_, i) => addDays(extra.start, i));
  // A group's guest stays at the group's price (Unit 12.1): no plan price, no stop-sell, nights from the block
  if (row.groupBlockId !== null) {
    if (addDays(extra.end, -1) > horizonEnd(ctx.businessDate)) {
      throw new DomainError('VALIDATION_ERROR', 'The stay ends beyond the sellable horizon.', { fieldErrors: { departure: ['beyond_horizon'], date: [horizonEnd(ctx.businessDate)] } });
    }
    const rateMinor = await groupRoomRate(tx, ctx, row.groupBlockId, row.roomTypeId);
    const full = await fullNights(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: added }], row.groupBlockId);
    if (full.length > 0) {
      throw new DomainError('NO_AVAILABILITY', 'Some of the extra nights are sold out.', { fieldErrors: { ...soldOut(row.groupBlockId), nights: full } });
    }
    return { added: added.map(night => ({ night, planMinor: rateMinor as bigint | null })), unpriced: [] as string[], currentMinor: nights.at(-1)!.amountMinor };
  }
  const found = await availabilityIn(tx, ctx, { arrival: extra.start, departure: extra.end, adults: row.adults, children: row.children }, { roomTypeId: row.roomTypeId, ratePlanId: row.ratePlanId });
  if (!found.ok) {
    throw new DomainError('VALIDATION_ERROR', 'The stay ends beyond the sellable horizon.', { fieldErrors: { departure: ['beyond_horizon'], date: [found.date] } });
  }
  const plan = found.types[0]?.plans[0];
  if (!plan) {
    throw new DomainError('CONFLICT', 'This rate plan is not for sale any more.', { fieldErrors: { ratePlanId: ['unavailable'] } });
  }
  // Length-of-stay and arrival or departure restrictions don't apply: the stay already began
  const problems = plan.quote.ok ? [] : plan.quote.problems;
  const closed = problems.filter(p => p.reason === 'stop_sell').map(p => p.night);
  if (closed.length > 0) {
    throw new DomainError('CONFLICT', 'This rate plan can\'t be sold for the extra nights.', { fieldErrors: { ratePlanId: ['restricted'], reasons: ['stop_sell'], nights: closed } });
  }
  const full = await fullNights(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: added }]);
  if (full.length > 0) {
    throw new DomainError('NO_AVAILABILITY', 'Some of the extra nights are sold out.', { fieldErrors: { roomTypeId: ['sold_out'], nights: full } });
  }
  const quoted = new Map(plan.quote.nights.map(n => [n.night, n.totalMinor]));
  return {
    added: added.map(night => ({ night, planMinor: quoted.get(night) ?? null })),
    unpriced: problems.filter(p => p.reason === 'no_price').map(p => p.night),
    // A guest in the house has at least their first night
    currentMinor: nights.at(-1)!.amountMinor,
  };
}

/**
 * Moves the departure of a guest in the house (FR-8.5): earlier releases nights from the new departure on;
 * later sells the extra nights in the guest's room, so it is refused (ROOM_CONFLICT) when that room is
 * taken. The extra nights cost the plan's price for them, or with `keepRate` the stay's last night's price
 * (`reservation.override_rate`, with a reason), which also covers nights the plan has no price for. An
 * extension ignores length-of-stay and arrival or departure restrictions (the stay already began) but not
 * stop-sell.
 */
export async function changeDeparture(ctx: TenantContext, tx: DbExecutor, input: ChangeDepartureData, audit: Audit) {
  const current = await lockReservation(tx, ctx, input.id, input.version);
  const { row, nights } = current;
  checkDeparture(ctx, row, input.departure);
  if (input.departure === row.departure) {
    await audit({ action: 'reservation.change_departure', entityType: 'reservation', entityId: row.id, reason: 'unchanged' });
    return { id: row.id, version: row.version, changed: false };
  }

  let after = nights;
  let kept: bigint | null = null;
  if (input.departure < row.departure) {
    after = await shorten(ctx, tx, current, input.departure);
  } else {
    if (input.keepRate && !can(ctx, 'reservation.override_rate')) {
      throw new DomainError('FORBIDDEN', 'You can\'t override the rate.', { fieldErrors: { keepRate: ['forbidden'] } });
    }
    const plan = await planExtension(ctx, tx, current, input.departure, true);
    if (!input.keepRate && plan.unpriced.length > 0) {
      throw new DomainError('CONFLICT', 'This rate plan has no price for some of the extra nights.', { fieldErrors: { ratePlanId: ['restricted'], reasons: ['no_price'], nights: plan.unpriced } });
    }
    kept = input.keepRate ? plan.currentMinor : null;
    await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: plan.added.map(n => n.night), release: [] }], row.groupBlockId);
    const priced = plan.added.map((n) => {
      const amountMinor = kept ?? n.planMinor!;
      // Where the plan has no price the quote is the price charged, so nothing reads as a discount
      return { night: n.night, amountMinor, quotedMinor: n.planMinor ?? amountMinor };
    });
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
    .set({
      departure: input.departure,
      ...(kept !== null && { rateOverrideReason: input.keepRate!.reason }),
      version: sql`${reservation.version} + 1`,
    })
    .where(eq(reservation.id, row.id))
    .returning({ version: reservation.version });
  await audit({
    action: 'reservation.change_departure',
    entityType: 'reservation',
    entityId: row.id,
    before: { departure: row.departure, total: toDecimalString(total(nights), ctx.currency) },
    after: {
      departure: input.departure,
      total: toDecimalString(total(after), ctx.currency),
      ...(kept !== null && { keptRate: toDecimalString(kept, ctx.currency) }),
    },
    reason: kept !== null ? input.keepRate!.reason : undefined,
  });
  return { id: row.id, version: updated!.version, changed: true };
}

export type DeparturePreview
  = | {
    ok: true;
    direction: 'later' | 'earlier' | 'same';
    /** The stay's last night's price, which `keepRate` charges. */
    current: string;
    /** Later: the extra nights at the plan's price (null: none). Earlier: the nights given up, as booked. */
    nights: { night: string; amount: string | null }[];
    totalBefore: string;
    /** The total at the plan's price (later) or without the nights given up (earlier); null while a night has no price. */
    totalAfter: string | null;
    /** Later: the total with every extra night at the current rate. */
    totalKept: string | null;
    /** Later: the extra nights with no price on the plan. */
    unpriced: string[];
  }
  | { ok: false; code: string; fieldErrors: Record<string, string[]> };

/**
 * The departure sheet's review step: the nights a new departure adds or gives up and their prices, at the
 * plan's price and at the current rate, without writing. Refuses what saving would, except a missing price,
 * which it reports in `unpriced` (keeping the current rate covers it).
 */
export async function previewDepartureIn(tx: DbExecutor, ctx: TenantContext, input: ChangeDepartureData): Promise<DeparturePreview> {
  try {
    const current = await lockReservation(tx, ctx, input.id, input.version, false);
    const { row, nights } = current;
    checkDeparture(ctx, row, input.departure);
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    const base = { current: money(nights.at(-1)!.amountMinor), totalBefore: money(total(nights)) };
    if (input.departure === row.departure) {
      return { ok: true, direction: 'same', ...base, nights: [], totalAfter: base.totalBefore, totalKept: null, unpriced: [] };
    }
    if (input.departure < row.departure) {
      const dropped = nights.filter(n => n.night >= input.departure);
      return {
        ok: true,
        direction: 'earlier',
        ...base,
        nights: dropped.map(n => ({ night: n.night, amount: money(n.amountMinor) })),
        totalAfter: money(total(nights.filter(n => n.night < input.departure))),
        totalKept: null,
        unpriced: [],
      };
    }
    const plan = await planExtension(ctx, tx, current, input.departure, false);
    const before = total(nights);
    return {
      ok: true,
      direction: 'later',
      ...base,
      nights: plan.added.map(n => ({ night: n.night, amount: n.planMinor === null ? null : money(n.planMinor) })),
      totalAfter: plan.unpriced.length > 0 ? null : money(plan.added.reduce((sum, n) => sum + n.planMinor!, before)),
      totalKept: money(before + plan.currentMinor * BigInt(plan.added.length)),
      unpriced: plan.unpriced,
    };
  } catch (error) {
    if (error instanceof DomainError) {
      return { ok: false, code: error.code, fieldErrors: error.fieldErrors ?? {} };
    }
    throw error;
  }
}
