import type { VehicleView } from './service/vehicles';
import type { NightRange, TapeBar, TapeChart, TapeRoom, TapeStay, TapeType } from './tape';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { guest, property, ratePlan, room, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { canOnProperty } from '@/server/rbac';
import { addDays, dateInTimeZone } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { cancellationFee } from './fees';
import { groupBlock, reservation, reservationNight, reservationVehicle, roomAssignment } from './schema';
import { vehiclesOf } from './service/vehicles';
import { clip, packLanes, uncovered, windowDays } from './tape';
import 'server-only';

// Reservation reads. Money leaves as decimal strings in the property's currency.

export type { VehicleView } from './service/vehicles';

export type ReservationDetail = Awaited<ReturnType<typeof getReservation>>;

/** One reservation of the current property with its guest, room type, plan and nights. */
export function getReservation(ctx: TenantContext, id: string) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: reservation.id,
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        source: reservation.source,
        guarantee: reservation.guarantee,
        specialRequests: reservation.specialRequests,
        rateOverrideReason: reservation.rateOverrideReason,
        version: reservation.version,
        roomTypeId: reservation.roomTypeId,
        ratePlanId: reservation.ratePlanId,
        cancelledAt: reservation.cancelledAt,
        cancelReason: reservation.cancelReason,
        noShowAt: reservation.noShowAt,
        cancellationFeeMinor: reservation.cancellationFeeMinor,
        policy: ratePlan.cancellationPolicy,
        createdAt: reservation.createdAt,
        guest: { id: guest.id, firstName: guest.firstName, lastName: guest.lastName, phone: guest.phone, email: guest.email, vip: guest.vip, nationality: guest.nationality },
        roomType: { code: roomType.code, name: roomType.name },
        ratePlan: { code: ratePlan.code, name: ratePlan.name, mealPlan: ratePlan.mealPlan, taxInclusive: ratePlan.taxInclusive },
        groupBlockId: reservation.groupBlockId,
        groupBlockName: groupBlock.name,
      })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .innerJoin(ratePlan, eq(ratePlan.id, reservation.ratePlanId))
      .leftJoin(groupBlock, eq(groupBlock.id, reservation.groupBlockId))
      .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, id)));
    if (!row) {
      return null;
    }
    const nights = await tx
      .select({ night: reservationNight.stayDate, amountMinor: reservationNight.amountMinor, quotedMinor: reservationNight.quotedMinor, currency: reservationNight.currency })
      .from(reservationNight)
      .where(and(eq(reservationNight.orgId, ctx.orgId), eq(reservationNight.reservationId, id)))
      .orderBy(asc(reservationNight.stayDate));
    const rooms = await tx
      .select({ number: room.number, start: roomAssignment.startDate, end: roomAssignment.endDate })
      .from(roomAssignment)
      .innerJoin(room, eq(room.id, roomAssignment.roomId))
      .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.reservationId, id), isNull(roomAssignment.releasedAt)))
      .orderBy(asc(roomAssignment.startDate));
    const vehicles = await vehiclesOf(tx, ctx, [id]);
    const total = nights.reduce((sum, n) => sum + n.amountMinor, 0n);
    const { createdAt, cancelledAt, noShowAt, cancellationFeeMinor, policy, groupBlockId, groupBlockName, ...fields } = row;
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    // What cancelling now, or a no-show, would charge (the sheets show it; the service recomputes it)
    const now = new Date();
    const cancelNow = cancellationFee({ policy, nights, arrival: row.arrival, timeZone: ctx.timezone, now, kind: 'cancel' });
    const noShowFee = cancellationFee({ policy, nights, arrival: row.arrival, timeZone: ctx.timezone, now, kind: 'no_show' });
    return {
      ...fields,
      // The day it was booked, at the hotel
      bookedOn: dateInTimeZone(createdAt, ctx.timezone),
      endedOn: cancelledAt ?? noShowAt ? dateInTimeZone((cancelledAt ?? noShowAt)!, ctx.timezone) : null,
      fee: cancellationFeeMinor === null ? null : money(cancellationFeeMinor),
      cancellation: {
        policy: policy.type === 'non_refundable' ? { type: 'non_refundable' as const } : { type: 'free_until' as const, before: policy.before },
        fee: money(cancelNow.feeMinor),
        free: cancelNow.free,
        freeUntil: cancelNow.freeUntil?.toISOString() ?? null,
        noShowFee: money(noShowFee.feeMinor),
      },
      timezone: ctx.timezone,
      currency: ctx.currency,
      nights: nights.map(n => ({
        night: n.night,
        amount: toDecimalString(n.amountMinor, n.currency),
        quoted: n.quotedMinor === n.amountMinor ? null : toDecimalString(n.quotedMinor, n.currency),
      })),
      total: toDecimalString(total, ctx.currency),
      /** The rooms held, in stay order (two or more after a mid-stay move). */
      rooms,
      /** The group block the reservation was picked up from (Unit 12.1). */
      group: groupBlockId && groupBlockName ? { id: groupBlockId, name: groupBlockName } : null,
      /** Vehicles that came with the stay (Unit 14.1), in the order they were added. */
      vehicles: vehicles.get(id) ?? [],
    };
  });
}

/**
 * The vehicles of a guest's latest stay at this property that had any, for offering when they book again
 * (FR-26.1). Empty when none of their stays here listed one.
 */
export function getGuestLastVehicles(ctx: TenantContext, guestId: string): Promise<VehicleView[]> {
  return withTenant(ctx, async (tx) => {
    const [latest] = await tx
      .select({ id: reservation.id })
      .from(reservation)
      .where(and(
        eq(reservation.orgId, ctx.orgId),
        eq(reservation.propertyId, ctx.propertyId),
        eq(reservation.guestId, guestId),
        sql`exists (select 1 from ${reservationVehicle} where ${reservationVehicle.reservationId} = ${reservation.id})`,
      ))
      .orderBy(desc(reservation.arrival), desc(reservation.createdAt))
      .limit(1);
    return latest ? (await vehiclesOf(tx, ctx, [latest.id])).get(latest.id) ?? [] : [];
  });
}

export type GuestStay = {
  id: string;
  confirmationNo: string;
  propertyName: string;
  propertySlug: string;
  arrival: string;
  departure: string;
  status: string;
  roomTypeCode: string;
  /** Whether the viewer may open the reservation (they have `reservation.read` on that property). */
  canOpen: boolean;
};

/** A guest's reservations at every property of the group, newest arrival first (PRD FR-5.3). */
export function getGuestStays(ctx: OrgContext, guestId: string): Promise<GuestStay[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: reservation.id,
        confirmationNo: reservation.confirmationNo,
        propertyId: reservation.propertyId,
        propertyName: property.name,
        propertySlug: property.slug,
        arrival: reservation.arrival,
        departure: reservation.departure,
        status: reservation.status,
        roomTypeCode: roomType.code,
      })
      .from(reservation)
      .innerJoin(property, eq(property.id, reservation.propertyId))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.guestId, guestId)))
      .orderBy(desc(reservation.arrival), desc(reservation.createdAt))
      .limit(100);
    return rows.map(({ propertyId, ...row }) => ({ ...row, canOpen: canOnProperty(ctx, propertyId, 'reservation.read') }));
  });
}

/** The active room types and rate plans of the property, for the reservation edit sheet. */
export function getBookingChoices(ctx: TenantContext) {
  return withTenant(ctx, async tx => ({
    roomTypes: await tx
      .select({ id: roomType.id, code: roomType.code, name: roomType.name })
      .from(roomType)
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)))
      .orderBy(asc(roomType.sort), asc(roomType.code)),
    ratePlans: await tx
      .select({ id: ratePlan.id, code: ratePlan.code, name: ratePlan.name })
      .from(ratePlan)
      .where(and(eq(ratePlan.orgId, ctx.orgId), eq(ratePlan.propertyId, ctx.propertyId), eq(ratePlan.isActive, true)))
      .orderBy(asc(ratePlan.sort), asc(ratePlan.code)),
  }));
}

export type BookingChoices = Awaited<ReturnType<typeof getBookingChoices>>;

export type RoomChoice = {
  id: string;
  number: string;
  floor: string | null;
  hkStatus: 'clean' | 'dirty' | 'inspected' | 'pickup';
  /** What holds it on the nights from `from` to departure: free, another stay, or a block. */
  state: 'free' | 'current' | 'occupied' | 'out_of_order';
  outOfService: boolean;
  holders: string[];
};

/**
 * The rooms of a reservation's type and what holds them from `from` (the first night that can still change)
 * to departure, for the room sheet. In room-number order; the service checks again when assigning.
 */
export function getRoomChoices(ctx: TenantContext, stay: { id: string; roomTypeId: string; departure: string }, from: string) {
  return withTenant(ctx, async (tx) => {
    const rooms = await tx
      .select({ id: room.id, number: room.number, floor: room.floor, hkStatus: room.hkStatus })
      .from(room)
      .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.roomTypeId, stay.roomTypeId), eq(room.isActive, true)))
      .orderBy(sql`length(${room.number})`, asc(room.number));
    const holds = await tx
      .select({ roomId: roomAssignment.roomId, reservationId: roomAssignment.reservationId, blockType: roomAssignment.blockType, confirmationNo: reservation.confirmationNo })
      .from(roomAssignment)
      .leftJoin(reservation, eq(reservation.id, roomAssignment.reservationId))
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        isNull(roomAssignment.releasedAt),
        lt(roomAssignment.startDate, stay.departure),
        gt(roomAssignment.endDate, from),
      ));
    return rooms.map((r): RoomChoice => {
      const mine = holds.filter(x => x.roomId === r.id);
      const others = mine.filter(x => x.reservationId !== stay.id && x.blockType !== 'out_of_service');
      return {
        ...r,
        state: others.some(x => x.blockType === 'out_of_order')
          ? 'out_of_order'
          : others.length > 0 ? 'occupied' : mine.some(x => x.reservationId === stay.id) ? 'current' : 'free',
        outOfService: mine.some(x => x.blockType === 'out_of_service'),
        holders: others.filter(x => x.confirmationNo).map(x => x.confirmationNo!),
      };
    });
  });
}

export type RoomBlockRow = {
  id: string;
  roomNumber: string;
  roomTypeCode: string;
  type: 'out_of_order' | 'out_of_service';
  reason: string;
  start: string;
  end: string;
};

/** Blocks that haven't ended by the business date, soonest first (FR-3.3). */
export function getRoomBlocks(ctx: TenantContext): Promise<RoomBlockRow[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: roomAssignment.id,
        roomNumber: room.number,
        roomTypeCode: roomType.code,
        type: roomAssignment.blockType,
        reason: roomAssignment.blockReason,
        start: roomAssignment.startDate,
        end: roomAssignment.endDate,
      })
      .from(roomAssignment)
      .innerJoin(room, eq(room.id, roomAssignment.roomId))
      .innerJoin(roomType, eq(roomType.id, room.roomTypeId))
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        eq(roomAssignment.kind, 'block'),
        isNull(roomAssignment.releasedAt),
        gt(roomAssignment.endDate, ctx.businessDate),
      ))
      .orderBy(asc(roomAssignment.startDate), sql`length(${room.number})`, asc(room.number));
    return rows.map(r => ({ ...r, type: r.type!, reason: r.reason ?? '' }));
  });
}

/** Active rooms of the property for the block sheet. */
export function getBlockableRooms(ctx: TenantContext) {
  return withTenant(ctx, tx => tx
    .select({ id: room.id, number: room.number, roomTypeCode: roomType.code })
    .from(room)
    .innerJoin(roomType, eq(roomType.id, room.roomTypeId))
    .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)))
    .orderBy(sql`length(${room.number})`, asc(room.number)));
}

/**
 * The tape chart for `days` nights from `start` (FR-7.1, Unit 2.5) in three queries, each a range overlap
 * on a gist index: the rooms by type, the active holds in the window and a night either side (stays and
 * blocks, with their guest),
 * and the active stays in the window, whose nights without a hold become each type's unassigned lanes.
 */
export function getTapeChart(ctx: TenantContext, start: string, days: number): Promise<TapeChart> {
  const window = { start, end: addDays(start, days) };
  // Holds are read one night past each edge, so an unassigned stretch knows whether it carries on
  const edges = { start: addDays(window.start, -1), end: addDays(window.end, 1) };
  const overlaps = (column: unknown, range: NightRange) => sql`${column} && daterange(${range.start}::date, ${range.end}::date, '[)')`;
  const guestName = sql<string>`btrim(${guest.firstName} || ' ' || ${guest.lastName})`;
  return withTenant(ctx, async (tx) => {
    // One after another: a transaction is one connection, and pg runs its queries in turn anyway
    const rooms = await tx
      .select({
        typeId: roomType.id,
        code: roomType.code,
        name: roomType.name,
        id: room.id,
        number: room.number,
        floor: room.floor,
        hkStatus: room.hkStatus,
      })
      .from(roomType)
      .leftJoin(room, and(eq(room.roomTypeId, roomType.id), eq(room.isActive, true)))
      .where(and(eq(roomType.orgId, ctx.orgId), eq(roomType.propertyId, ctx.propertyId), eq(roomType.isActive, true)))
      .orderBy(asc(roomType.sort), asc(roomType.code), sql`length(${room.number})`, asc(room.number));
    const holds = await tx
      .select({
        id: roomAssignment.id,
        roomId: roomAssignment.roomId,
        reservationId: roomAssignment.reservationId,
        blockType: roomAssignment.blockType,
        reason: roomAssignment.blockReason,
        start: roomAssignment.startDate,
        end: roomAssignment.endDate,
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        version: reservation.version,
        roomTypeId: reservation.roomTypeId,
        ratePlanId: reservation.ratePlanId,
        guarantee: reservation.guarantee,
        specialRequests: reservation.specialRequests,
        source: reservation.source,
        channel: reservation.channel,
        channelRef: reservation.channelRef,
        guestName,
      })
      .from(roomAssignment)
      .leftJoin(reservation, eq(reservation.id, roomAssignment.reservationId))
      .leftJoin(guest, eq(guest.id, reservation.guestId))
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        isNull(roomAssignment.releasedAt),
        overlaps(roomAssignment.stay, edges),
      ));
    const stays = await tx
      .select({
        reservationId: reservation.id,
        roomTypeId: reservation.roomTypeId,
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        version: reservation.version,
        ratePlanId: reservation.ratePlanId,
        guarantee: reservation.guarantee,
        specialRequests: reservation.specialRequests,
        source: reservation.source,
        channel: reservation.channel,
        channelRef: reservation.channelRef,
        guestName,
      })
      .from(reservation)
      .innerJoin(guest, eq(guest.id, reservation.guestId))
      .where(and(
        eq(reservation.orgId, ctx.orgId),
        eq(reservation.propertyId, ctx.propertyId),
        inArray(reservation.status, ['confirmed', 'checked_in']),
        overlaps(reservation.stay, window),
      ))
      .orderBy(asc(reservation.arrival), asc(reservation.confirmationNo));

    const bar = (id: string, kind: TapeBar['kind'], range: NightRange, stay: TapeStay | null, reason: string | null): TapeBar => {
      const shown = clip(range, window)!;
      return { id, kind, ...shown, continuesBefore: range.start < window.start, continuesAfter: range.end > window.end, stay, reason };
    };
    const types = new Map<string, TapeType>();
    const roomsById = new Map<string, TapeRoom>();
    for (const r of rooms) {
      const type = types.get(r.typeId) ?? { id: r.typeId, code: r.code, name: r.name, rooms: [], unassigned: [] };
      types.set(r.typeId, type);
      if (r.id) {
        const tapeRoom: TapeRoom = { id: r.id, number: r.number!, floor: r.floor, hkStatus: r.hkStatus!, bars: [], outOfService: [] };
        type.rooms.push(tapeRoom);
        roomsById.set(r.id, tapeRoom);
      }
    }
    const held = new Map<string, NightRange[]>();
    for (const h of holds) {
      if (h.reservationId) {
        held.set(h.reservationId, [...(held.get(h.reservationId) ?? []), { start: h.start, end: h.end }]);
      }
      const tapeRoom = roomsById.get(h.roomId);
      if (!tapeRoom || !clip(h, window)) {
        continue;
      }
      if (h.blockType === 'out_of_service') {
        tapeRoom.outOfService.push({ ...clip(h, window)!, reason: h.reason ?? '' });
      } else if (h.blockType === 'out_of_order') {
        tapeRoom.bars.push(bar(h.id, 'out_of_order', h, null, h.reason ?? ''));
      } else {
        tapeRoom.bars.push(bar(h.id, 'stay', h, {
          reservationId: h.reservationId!,
          confirmationNo: h.confirmationNo!,
          guestName: h.guestName,
          status: h.status!,
          arrival: h.arrival!,
          departure: h.departure!,
          adults: h.adults!,
          children: h.children!,
          version: h.version!,
          roomTypeId: h.roomTypeId!,
          ratePlanId: h.ratePlanId!,
          guarantee: h.guarantee!,
          specialRequests: h.specialRequests,
          source: h.source!,
          channel: h.channel,
          channelRef: h.channelRef,
        }, null));
      }
    }
    for (const tapeRoom of roomsById.values()) {
      tapeRoom.bars.sort((a, b) => (a.start < b.start ? -1 : 1));
      tapeRoom.outOfService.sort((a, b) => (a.start < b.start ? -1 : 1));
    }
    const unassigned = new Map<string, TapeBar[]>();
    for (const s of stays) {
      const { roomTypeId } = s;
      const stay: TapeStay = s;
      const nights = { start: s.arrival, end: s.departure };
      // Gaps are found one night past each edge: one reaching past the window carries on beyond it
      for (const gap of uncovered(clip(nights, edges)!, held.get(s.reservationId) ?? [])) {
        if (clip(gap, window)) {
          unassigned.set(roomTypeId, [...(unassigned.get(roomTypeId) ?? []), bar(`unassigned:${s.reservationId}:${gap.start}`, 'stay', gap, stay, null)]);
        }
      }
    }
    for (const [typeId, bars] of unassigned) {
      const type = types.get(typeId);
      if (type) {
        type.unassigned = packLanes(bars);
      }
    }
    return { ...window, days: windowDays(start, days), businessDate: ctx.businessDate, types: [...types.values()] };
  });
}
