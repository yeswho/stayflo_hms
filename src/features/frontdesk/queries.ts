import type { VehicleView } from '@/features/reservations';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import { vehiclesOf } from '@/features/reservations';
import { guest, property, reservation, room, roomAssignment, roomType } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { can } from '@/server/rbac';
import { addDays } from '@/utils/BusinessDate';
import { registration } from './schema';
import 'server-only';

// Front desk reads (Unit 2.7): a stay's registration, and everything its printed card shows.

export type RegistrationView = {
  purposeOfVisit: string | null;
  arrivedFrom: string | null;
  nextDestination: string | null;
  signedAt: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  scanCount: number;
  /** The scans' keys, only for `guest.pii.read` (opening one is audited). */
  scanKeys: string[];
};

/** The registration of a reservation, or null before check-in. */
export function getRegistration(ctx: TenantContext, reservationId: string): Promise<RegistrationView | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        purposeOfVisit: registration.purposeOfVisit,
        arrivedFrom: registration.arrivedFrom,
        nextDestination: registration.nextDestination,
        signedAt: registration.signedAt,
        keys: registration.idScanKeys,
        checkedInAt: reservation.checkedInAt,
        checkedOutAt: reservation.checkedOutAt,
      })
      .from(registration)
      .innerJoin(reservation, eq(reservation.id, registration.reservationId))
      .where(and(eq(registration.orgId, ctx.orgId), eq(registration.propertyId, ctx.propertyId), eq(registration.reservationId, reservationId)));
    if (!row) {
      return null;
    }
    const { keys, signedAt, checkedInAt, checkedOutAt, ...fields } = row;
    return {
      ...fields,
      signedAt: signedAt?.toISOString() ?? null,
      checkedInAt: checkedInAt?.toISOString() ?? null,
      checkedOutAt: checkedOutAt?.toISOString() ?? null,
      scanCount: keys.length,
      scanKeys: can(ctx, 'guest.pii.read') ? keys : [],
    };
  });
}

export type RegistrationCardData = NonNullable<Awaited<ReturnType<typeof getRegistrationCard>>>;

/**
 * The registration card of a booked or in-house stay (FR-8.2): the hotel, the stay, the guest and what
 * they declared at check-in. Passport, visa and ID numbers are PII and never printed: the guest writes
 * them on the card.
 */
export function getRegistrationCard(ctx: TenantContext, reservationId: string) {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        roomType: roomType.name,
        guest: {
          firstName: guest.firstName,
          lastName: guest.lastName,
          nationality: guest.nationality,
          phone: guest.phone,
          email: guest.email,
          dob: guest.dob,
          address: guest.address,
          company: guest.company,
          idDocType: guest.idDocType,
        },
        hotel: { name: property.name, address: property.address, taxId: property.taxId },
      })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .innerJoin(property, eq(property.id, reservation.propertyId))
      .where(and(eq(reservation.orgId, ctx.orgId), eq(reservation.propertyId, ctx.propertyId), eq(reservation.id, reservationId)));
    if (!row) {
      return null;
    }
    const rooms = await tx
      .select({ number: room.number })
      .from(roomAssignment)
      .innerJoin(room, eq(room.id, roomAssignment.roomId))
      .where(and(eq(roomAssignment.orgId, ctx.orgId), eq(roomAssignment.reservationId, reservationId), isNull(roomAssignment.releasedAt)))
      .orderBy(asc(roomAssignment.startDate));
    const [declared] = await tx
      .select({ purposeOfVisit: registration.purposeOfVisit, arrivedFrom: registration.arrivedFrom, nextDestination: registration.nextDestination })
      .from(registration)
      .where(and(eq(registration.orgId, ctx.orgId), eq(registration.reservationId, reservationId)));
    const vehicles = (await vehiclesOf(tx, ctx, [reservationId])).get(reservationId) ?? [];
    return { ...row, rooms: [...new Set(rooms.map(r => r.number))], declared: declared ?? null, vehicles };
  });
}

export type BoardStay = {
  id: string;
  version: number;
  confirmationNo: string;
  status: 'confirmed' | 'checked_in' | 'checked_out';
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  roomTypeId: string;
  roomTypeCode: string;
  guest: { id: string; name: string; nationality: string | null; vip: boolean };
  /** The room of the night that matters here (tonight, or the last night for a departure); null without one. */
  room: { number: string; hkStatus: 'clean' | 'dirty' | 'inspected' | 'pickup'; outOfService: boolean } | null;
  /** Vehicles that came with the stay (FR-26.1), in the order they were added. */
  vehicles: StayVehicle[];
};

type StayVehicle = VehicleView;

type RoomStatusCounts = {
  total: number;
  /** Rooms by housekeeping status, split by whether a guest is in them now. */
  hk: Record<'clean' | 'inspected' | 'dirty' | 'pickup', { vacant: number; occupied: number }>;
  outOfOrder: number;
  outOfService: number;
};

export type FrontDeskBoard = {
  /** Confirmed or already checked-in arrivals of the business date. */
  arrivals: BoardStay[];
  /** Guests due out by the business date (still in), and those who left today. */
  departures: BoardStay[];
  /** Guests staying tonight. */
  inHouse: BoardStay[];
  rooms: RoomStatusCounts;
};

const HK = ['clean', 'inspected', 'dirty', 'pickup'] as const;

/**
 * The front desk's day (FR-8.1): arrivals, departures and guests in the house for the business date, and
 * the rooms by housekeeping status and occupancy. A room is occupied while a checked-in guest holds it
 * tonight or is due out from it and hasn't left. Four queries, each bounded by the business date.
 */
export function getFrontDeskBoard(ctx: TenantContext): Promise<FrontDeskBoard> {
  const today = ctx.businessDate;
  return withTenant(ctx, async (tx) => {
    const stays = await tx
      .select({
        id: reservation.id,
        version: reservation.version,
        confirmationNo: reservation.confirmationNo,
        status: reservation.status,
        arrival: reservation.arrival,
        departure: reservation.departure,
        adults: reservation.adults,
        children: reservation.children,
        roomTypeId: reservation.roomTypeId,
        roomTypeCode: roomType.code,
        firstName: guest.firstName,
        lastName: guest.lastName,
        guestId: guest.id,
        nationality: guest.nationality,
        vip: guest.vip,
      })
      .from(reservation)
      .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
      .innerJoin(roomType, eq(roomType.id, reservation.roomTypeId))
      .where(and(
        eq(reservation.orgId, ctx.orgId),
        eq(reservation.propertyId, ctx.propertyId),
        or(
          and(eq(reservation.arrival, today), inArray(reservation.status, ['confirmed', 'checked_in'])),
          eq(reservation.status, 'checked_in'),
          // Left today: due today, or on the arrival day (which keeps the first night, so departs tomorrow)
          and(eq(reservation.status, 'checked_out'), or(eq(reservation.departure, today), eq(reservation.arrival, today))),
        ),
      ))
      .orderBy(asc(reservation.confirmationNo));
    const ids = stays.map(s => s.id);
    const holds = ids.length === 0
      ? []
      : await tx
          .select({ reservationId: roomAssignment.reservationId, roomId: roomAssignment.roomId, start: roomAssignment.startDate, end: roomAssignment.endDate })
          .from(roomAssignment)
          .where(and(eq(roomAssignment.orgId, ctx.orgId), inArray(roomAssignment.reservationId, ids), isNull(roomAssignment.releasedAt)));
    const rooms = await tx
      .select({ id: room.id, number: room.number, hkStatus: room.hkStatus })
      .from(room)
      .where(and(eq(room.orgId, ctx.orgId), eq(room.propertyId, ctx.propertyId), eq(room.isActive, true)));
    // Blocks on tonight's night: out of order takes the room out, out of service only flags it
    const blocks = await tx
      .select({ roomId: roomAssignment.roomId, type: roomAssignment.blockType })
      .from(roomAssignment)
      .where(and(
        eq(roomAssignment.orgId, ctx.orgId),
        eq(roomAssignment.propertyId, ctx.propertyId),
        eq(roomAssignment.kind, 'block'),
        isNull(roomAssignment.releasedAt),
        lte(roomAssignment.startDate, today),
        gt(roomAssignment.endDate, today),
      ));
    const vehicles = await vehiclesOf(tx, ctx, ids);
    const byId = new Map(rooms.map(r => [r.id, r]));
    const oos = new Set(blocks.filter(b => b.type === 'out_of_service').map(b => b.roomId));
    const ooo = new Set(blocks.filter(b => b.type === 'out_of_order').map(b => b.roomId));

    const board = stays.map((s): BoardStay => {
      // Tonight's room, or for a guest leaving (today or overdue) the room of their last night
      const night = s.departure > today ? (s.arrival > today ? s.arrival : today) : addDays(s.departure, -1);
      const hold = holds.find(h => h.reservationId === s.id && h.start <= night && h.end > night);
      const r = hold ? byId.get(hold.roomId) : undefined;
      return {
        id: s.id,
        version: s.version,
        confirmationNo: s.confirmationNo,
        status: s.status as BoardStay['status'],
        arrival: s.arrival,
        departure: s.departure,
        adults: s.adults,
        children: s.children,
        roomTypeId: s.roomTypeId,
        roomTypeCode: s.roomTypeCode,
        guest: { id: s.guestId, name: `${s.firstName} ${s.lastName}`.trim(), nationality: s.nationality, vip: s.vip },
        room: r ? { number: r.number, hkStatus: r.hkStatus, outOfService: oos.has(r.id) } : null,
        vehicles: vehicles.get(s.id) ?? [],
      };
    });
    const byRoom = (a: BoardStay, b: BoardStay) => (a.room?.number ?? '￿').localeCompare(b.room?.number ?? '￿', undefined, { numeric: true }) || a.confirmationNo.localeCompare(b.confirmationNo);
    const occupied = new Set(stays
      .filter(s => s.status === 'checked_in')
      .flatMap((s) => {
        const night = s.departure > today ? today : addDays(s.departure, -1);
        return holds.filter(h => h.reservationId === s.id && h.start <= night && h.end > night).map(h => h.roomId);
      }));
    const hk = Object.fromEntries(HK.map(status => [status, { vacant: 0, occupied: 0 }])) as RoomStatusCounts['hk'];
    for (const r of rooms.filter(x => !ooo.has(x.id))) {
      hk[r.hkStatus][occupied.has(r.id) ? 'occupied' : 'vacant'] += 1;
    }

    return {
      arrivals: board.filter(s => s.arrival === today && s.status !== 'checked_out').sort(byRoom),
      departures: board.filter(s => s.status === 'checked_out' || (s.status === 'checked_in' && s.departure <= today)).sort(byRoom),
      inHouse: board.filter(s => s.status === 'checked_in' && s.departure > today).sort(byRoom),
      rooms: { total: rooms.length, hk, outOfOrder: ooo.size, outOfService: [...oos].filter(id => byId.has(id) && !ooo.has(id)).length },
    };
  });
}
