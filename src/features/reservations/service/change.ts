import type { CancelReservationData, ChannelSale, ModifyReservationData, NoShowData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, sql } from 'drizzle-orm';
import { availabilityIn } from '@/features/rates';
import { ratePlan } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can } from '@/server/rbac';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toDecimalString, toMinor } from '@/utils/money';
import { cancellationFee } from '../fees';
import { channelBlocks } from '../model';
import { reservation, reservationNight } from '../schema';
import { emailsGuest, queueBookingEmail } from './emails';
import { checkOccupancy, groupRoomRate } from './groups';
import { adjustInventory, fullNights } from './inventory';
import { followStay } from './rooms';
import 'server-only';

// Changing a reservation after booking (PRD FR-6.3–6.5, ARCHITECTURE §7.1): modify with a re-quote, cancel,
// no-show. Each locks the reservation row, checks the version the user saw, adjusts inventory in ascending
// (room_type_id, stay_date) order, moves its room holds along (service/rooms.ts), and bumps the version.

type Audit = (entry: AuditEntry) => Promise<void>;
type Night = { night: string; amountMinor: bigint; quotedMinor: bigint };

/**
 * The reservation with its nights, under its row lock unless only previewing. VERSION_CONFLICT when someone
 * changed it since the user opened it.
 */
export async function lockReservation(tx: DbExecutor, ctx: TenantContext, id: string, version: number, lock = true) {
  const query = tx
    .select()
    .from(reservation)
    .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)));
  const [row] = lock ? await query.for('update') : await query;
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This reservation does not exist at this property.');
  }
  if (row.version !== version) {
    throw new DomainError('VERSION_CONFLICT', 'Someone changed this reservation since you opened it.', { fieldErrors: { version: [String(row.version)] } });
  }
  const nights: Night[] = await tx
    .select({ night: reservationNight.stayDate, amountMinor: reservationNight.amountMinor, quotedMinor: reservationNight.quotedMinor })
    .from(reservationNight)
    .where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, id)))
    .orderBy(asc(reservationNight.stayDate));
  return { row, nights };
}

function requireConfirmed(status: string) {
  if (status !== 'confirmed') {
    throw new DomainError('CONFLICT', 'Only a confirmed reservation can be changed.', { fieldErrors: { status: [status] } });
  }
}

/** The field a sold-out night is reported on: the group block when the stay takes its rooms, else the room type. */
export const soldOut = (groupBlockId: string | null): Record<string, string[]> => (groupBlockId === null ? { roomTypeId: ['sold_out'] } : { groupBlockId: ['full'] });

const total = (nights: { amountMinor: bigint }[]) => nights.reduce((sum, n) => sum + n.amountMinor, 0n);

/**
 * Works out a modification without writing anything: the new nights and prices, and what to sell and
 * release. Throws the same refusals the modify action returns. The edit sheet's preview runs this too.
 */
async function planModification(tx: DbExecutor, ctx: TenantContext, input: ModifyReservationData, current: Awaited<ReturnType<typeof lockReservation>>, channel?: ChannelSale) {
  const { row, nights: before } = current;
  requireConfirmed(row.status);
  if (input.override && !can(ctx, 'reservation.override_rate')) {
    throw new DomainError('FORBIDDEN', 'You can\'t override the rate.', { fieldErrors: { override: ['forbidden'] } });
  }
  // An OTA modification sends every night's price: a new price is a change even on the same dates
  const repriced = channel !== undefined && (channel.nights.size !== before.length || before.some(n => channel.nights.get(n.night) !== n.amountMinor));
  const stayChanged = input.override !== null
    || repriced
    || input.roomTypeId !== row.roomTypeId
    || input.ratePlanId !== row.ratePlanId
    || input.arrival !== row.arrival
    || input.departure !== row.departure
    || input.adults !== row.adults
    || input.children !== row.children;
  if (!stayChanged) {
    return { stayChanged, before, after: before, changes: [], rateOverrideReason: row.rateOverrideReason };
  }
  if (row.arrival < ctx.businessDate) {
    throw new DomainError('CONFLICT', 'The arrival day has passed: check the guest in or mark a no-show.', { fieldErrors: { arrival: ['passed'] } });
  }

  if (row.groupBlockId !== null) {
    return { stayChanged, ...(await planGroupModification(tx, ctx, input, current, row.groupBlockId)) };
  }

  const found = await availabilityIn(tx, ctx, input, { roomTypeId: input.roomTypeId, ratePlanId: input.ratePlanId });
  if (!found.ok) {
    throw new DomainError('VALIDATION_ERROR', found.reason === 'past' ? 'Arrival is before the business date.' : 'The stay ends beyond the sellable horizon.', {
      fieldErrors: found.reason === 'past' ? { arrival: ['past'], date: [found.date] } : { departure: ['beyond_horizon'], date: [found.date] },
    });
  }
  const type = found.types[0];
  if (!type) {
    throw new DomainError('NOT_FOUND', 'This room type does not exist or is inactive.', { fieldErrors: { roomTypeId: ['not_found'] } });
  }
  const plan = type.plans[0];
  if (!plan) {
    throw new DomainError('CONFLICT', 'This rate plan is not for sale.', { fieldErrors: { ratePlanId: ['unavailable'] } });
  }

  const sameType = type.id === row.roomTypeId;
  const keepPrices = sameType && plan.id === row.ratePlanId && input.adults === row.adults && input.children === row.children;
  const held = new Map(before.map(n => [n.night, n]));
  // A night the guest already holds on this type stays theirs even if it is now closed to sale; one they
  // keep at its booked price needs no price today
  const problems = plan.quote.ok
    ? []
    : plan.quote.problems.filter(p => (channel
        ? channelBlocks(p)
        : !(
            (p.reason === 'stop_sell' && sameType && held.has(p.night))
            || (p.reason === 'no_price' && (input.override !== null || (keepPrices && held.has(p.night))))
          )));
  if (problems.length > 0) {
    throw new DomainError('CONFLICT', 'This rate plan can\'t be sold for this stay.', {
      fieldErrors: { ratePlanId: ['restricted'], reasons: [...new Set(problems.map(p => p.reason))] },
    });
  }

  const quoted = new Map(plan.quote.nights.map(n => [n.night, n.totalMinor]));
  let overrideMinor: bigint | null = null;
  if (input.override) {
    overrideMinor = toMinor(input.override.amount, ctx.currency);
    if (overrideMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'The price must be above zero.', { fieldErrors: { 'override.amount': ['not_positive'] } });
    }
  }
  const dates = Array.from({ length: found.nights }, (_, i) => addDays(input.arrival, i));
  const after: Night[] = dates.map((night) => {
    const kept = keepPrices ? held.get(night) : undefined;
    const quotedMinor = kept?.quotedMinor ?? quoted.get(night) ?? 0n;
    return { night, quotedMinor, amountMinor: channel?.nights.get(night) ?? overrideMinor ?? kept?.amountMinor ?? quotedMinor };
  });

  const newDates = new Set(dates);
  const changes = sameType
    ? [{ roomTypeId: type.id, sell: dates.filter(d => !held.has(d)), release: before.map(n => n.night).filter(d => !newDates.has(d)) }]
    : [{ roomTypeId: row.roomTypeId, sell: [], release: before.map(n => n.night) }, { roomTypeId: type.id, sell: dates, release: [] }];
  const rateOverrideReason = channel?.reason ?? input.override?.reason ?? (keepPrices ? row.rateOverrideReason : null);
  return { stayChanged, before, after, changes, rateOverrideReason, ratePlanId: plan.id };
}

/**
 * A modification of a group block's reservation (Unit 12.1): on the block's rate plan, on a room type the
 * block holds, at the group's price for it (or an override); nights kept on the same type and occupancy keep
 * their price. Its nights come from the block (`adjustInventory` with the block).
 */
async function planGroupModification(tx: DbExecutor, ctx: TenantContext, input: ModifyReservationData, current: Awaited<ReturnType<typeof lockReservation>>, groupBlockId: string) {
  const { row, nights: before } = current;
  if (input.ratePlanId !== row.ratePlanId) {
    throw new DomainError('CONFLICT', 'A group reservation stays on the group\'s rate plan.', { fieldErrors: { ratePlanId: ['group_plan'] } });
  }
  if (input.arrival < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'Arrival is before the business date.', { fieldErrors: { arrival: ['past'], date: [ctx.businessDate] } });
  }
  const rateMinor = await groupRoomRate(tx, ctx, groupBlockId, input.roomTypeId);
  await checkOccupancy(tx, ctx, input.roomTypeId, input.adults, input.children);
  let overrideMinor: bigint | null = null;
  if (input.override) {
    overrideMinor = toMinor(input.override.amount, ctx.currency);
    if (overrideMinor <= 0n) {
      throw new DomainError('VALIDATION_ERROR', 'The price must be above zero.', { fieldErrors: { 'override.amount': ['not_positive'] } });
    }
  }
  const sameType = input.roomTypeId === row.roomTypeId;
  const keepPrices = sameType && input.adults === row.adults && input.children === row.children;
  const held = new Map(before.map(n => [n.night, n]));
  const dates = Array.from({ length: daysBetween(input.arrival, input.departure) }, (_, i) => addDays(input.arrival, i));
  const after: Night[] = dates.map((night) => {
    const kept = keepPrices ? held.get(night) : undefined;
    return { night, quotedMinor: kept?.quotedMinor ?? rateMinor, amountMinor: overrideMinor ?? kept?.amountMinor ?? rateMinor };
  });
  const newDates = new Set(dates);
  const changes = sameType
    ? [{ roomTypeId: row.roomTypeId, sell: dates.filter(d => !held.has(d)), release: before.map(n => n.night).filter(d => !newDates.has(d)) }]
    : [{ roomTypeId: row.roomTypeId, sell: [], release: before.map(n => n.night) }, { roomTypeId: input.roomTypeId, sell: dates, release: [] }];
  const rateOverrideReason = input.override?.reason ?? (keepPrices ? row.rateOverrideReason : null);
  return { before, after, changes, rateOverrideReason, ratePlanId: row.ratePlanId };
}

/** `channel`: an OTA modification (Unit 9.4), at the OTA's nightly prices and without rate restrictions. */
export async function modifyReservation(ctx: TenantContext, tx: DbExecutor, input: ModifyReservationData, audit: Audit, channel?: ChannelSale) {
  const current = await lockReservation(tx, ctx, input.id, input.version);
  const { row } = current;
  const plan = await planModification(tx, ctx, input, current, channel);
  const detailsChanged = input.guarantee !== row.guarantee || input.specialRequests !== row.specialRequests;
  if (!plan.stayChanged && !detailsChanged) {
    await audit({ action: 'reservation.modify', entityType: 'reservation', entityId: row.id, reason: 'unchanged' });
    return { id: row.id, version: row.version, changed: false };
  }

  if (plan.stayChanged) {
    // Name the full nights up front; the capacity CHECK still decides a race (→ NO_AVAILABILITY)
    const full = await fullNights(tx, ctx, plan.changes, row.groupBlockId);
    if (full.length > 0) {
      throw new DomainError('NO_AVAILABILITY', 'Some nights of this stay are sold out.', { fieldErrors: { ...soldOut(row.groupBlockId), nights: full } });
    }
    await adjustInventory(tx, ctx, plan.changes, row.groupBlockId);
    // Rooms follow the stay: another type gives up its rooms, the same type keeps what still fits (Unit 2.4)
    await followStay(tx, ctx, row.id, { start: row.arrival, end: row.departure }, input.roomTypeId === row.roomTypeId ? { start: input.arrival, end: input.departure } : null);
    // Nothing of a confirmed stay is posted yet (the trigger refuses it otherwise), so the snapshot is redone
    await tx.delete(reservationNight).where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, row.id)));
    await tx.insert(reservationNight).values(plan.after.map(n => ({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      reservationId: row.id,
      stayDate: n.night,
      ratePlanId: plan.ratePlanId!,
      amountMinor: n.amountMinor,
      quotedMinor: n.quotedMinor,
      currency: ctx.currency,
    })));
  }
  const [updated] = await tx
    .update(reservation)
    .set({
      roomTypeId: input.roomTypeId,
      ratePlanId: input.ratePlanId,
      arrival: input.arrival,
      departure: input.departure,
      adults: input.adults,
      children: input.children,
      guarantee: input.guarantee,
      specialRequests: input.specialRequests,
      rateOverrideReason: plan.rateOverrideReason,
      version: sql`${reservation.version} + 1`,
    })
    .where(and(eq(reservation.id, row.id), eq(reservation.version, row.version)))
    .returning({ version: reservation.version });

  const fields = ['roomTypeId', 'ratePlanId', 'arrival', 'departure', 'adults', 'children', 'guarantee', 'specialRequests'] as const;
  const changed = fields.filter(f => input[f] !== row[f]);
  await audit({
    action: 'reservation.modify',
    entityType: 'reservation',
    entityId: row.id,
    before: { ...Object.fromEntries(changed.map(f => [f, row[f]])), total: toDecimalString(total(plan.before), ctx.currency) },
    after: {
      ...Object.fromEntries(changed.map(f => [f, input[f]])),
      total: toDecimalString(total(plan.after), ctx.currency),
      ...(input.override && { override: toDecimalString(toMinor(input.override.amount, ctx.currency), ctx.currency) }),
      ...(channel && { channelRef: channel.channelRef }),
    },
    reason: channel?.reason ?? input.override?.reason,
  });
  if (emailsGuest(row)) {
    await queueBookingEmail(tx, ctx, row.id, 'booking_modified', `v${updated!.version}`);
  }
  return { id: row.id, version: updated!.version, changed: true };
}

/** Releases the nights from the business date on, records the fee and announces it (cancel and no-show). */
async function endReservation(
  ctx: TenantContext,
  tx: DbExecutor,
  input: { id: string; version: number; waiveFee: boolean; reason?: string },
  kind: 'cancelled' | 'no_show',
  audit: Audit,
) {
  if (input.waiveFee && !can(ctx, 'reservation.override_rate')) {
    throw new DomainError('FORBIDDEN', 'You can\'t waive the fee.', { fieldErrors: { waiveFee: ['forbidden'] } });
  }
  const { row, nights } = await lockReservation(tx, ctx, input.id, input.version);
  requireConfirmed(row.status);
  if (kind === 'no_show' && row.arrival > ctx.businessDate) {
    throw new DomainError('CONFLICT', 'A guest can be a no-show only from the arrival day.', { fieldErrors: { arrival: ['not_yet'] } });
  }
  const [policyRow] = await tx
    .select({ policy: ratePlan.cancellationPolicy })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.id, row.ratePlanId)));
  const now = new Date();
  const quote = cancellationFee({ policy: policyRow!.policy, nights, arrival: row.arrival, timeZone: ctx.timezone, now, kind: kind === 'no_show' ? 'no_show' : 'cancel' });
  const feeMinor = input.waiveFee ? 0n : quote.feeMinor;

  await adjustInventory(tx, ctx, [{ roomTypeId: row.roomTypeId, sell: [], release: nights.map(n => n.night).filter(d => d >= ctx.businessDate) }], row.groupBlockId);
  // Rooms are freed from the business date on; nights before it keep their room as history
  await followStay(tx, ctx, row.id, { start: row.arrival, end: row.departure }, ctx.businessDate > row.arrival ? { start: row.arrival, end: ctx.businessDate } : null);
  await tx
    .update(reservation)
    .set({
      status: kind,
      ...(kind === 'cancelled' ? { cancelledAt: now, cancelReason: input.reason } : { noShowAt: now }),
      cancellationFeeMinor: feeMinor,
      version: sql`${reservation.version} + 1`,
    })
    .where(eq(reservation.id, row.id));
  await emit(tx, 'reservation.cancelled', { propertyId: ctx.propertyId, reservationId: row.id, kind, feeMinor: feeMinor.toString(), currency: ctx.currency });
  if (kind === 'cancelled' && emailsGuest(row)) {
    await queueBookingEmail(tx, ctx, row.id, 'booking_cancelled', 'cancelled');
  }
  await audit({
    action: kind === 'cancelled' ? 'reservation.cancel' : 'reservation.no_show',
    entityType: 'reservation',
    entityId: row.id,
    before: { status: row.status },
    after: {
      status: kind,
      fee: toDecimalString(feeMinor, ctx.currency),
      ...(input.waiveFee && { waivedFee: toDecimalString(quote.feeMinor, ctx.currency) }),
    },
    reason: input.reason,
  });
  return { id: row.id, feeMinor: feeMinor.toString() };
}

export const cancelReservation = (ctx: TenantContext, tx: DbExecutor, input: CancelReservationData, audit: Audit) =>
  endReservation(ctx, tx, input, 'cancelled', audit);

export const markNoShow = (ctx: TenantContext, tx: DbExecutor, input: NoShowData, audit: Audit) =>
  endReservation(ctx, tx, input, 'no_show', audit);

export type ModificationPreview
  = | { ok: true; changed: boolean; nights: { night: string; before: string | null; after: string | null }[]; totalBefore: string; totalAfter: string }
    | { ok: false; code: string; fieldErrors: Record<string, string[]> };

/**
 * The edit sheet's review step: the modification's nights before and after, without writing. A night to
 * sell that has no room left reports NO_AVAILABILITY, as saving would.
 */
export async function previewIn(tx: DbExecutor, ctx: TenantContext, input: ModifyReservationData): Promise<ModificationPreview> {
  try {
    const current = await lockReservation(tx, ctx, input.id, input.version, false);
    const plan = await planModification(tx, ctx, input, current);
    const full = await fullNights(tx, ctx, plan.changes, current.row.groupBlockId);
    if (full.length > 0) {
      return { ok: false, code: 'NO_AVAILABILITY', fieldErrors: { ...soldOut(current.row.groupBlockId), nights: full } };
    }
    const byNight = new Map<string, { before: string | null; after: string | null }>();
    for (const n of plan.before) {
      byNight.set(n.night, { before: toDecimalString(n.amountMinor, ctx.currency), after: null });
    }
    for (const n of plan.after) {
      byNight.set(n.night, { before: byNight.get(n.night)?.before ?? null, after: toDecimalString(n.amountMinor, ctx.currency) });
    }
    return {
      ok: true,
      changed: plan.stayChanged,
      nights: [...byNight.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([night, v]) => ({ night, ...v })),
      totalBefore: toDecimalString(total(plan.before), ctx.currency),
      totalAfter: toDecimalString(total(plan.after), ctx.currency),
    };
  } catch (error) {
    if (error instanceof DomainError) {
      return { ok: false, code: error.code, fieldErrors: error.fieldErrors ?? {} };
    }
    throw error;
  }
}
