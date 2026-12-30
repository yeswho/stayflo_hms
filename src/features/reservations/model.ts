import { z } from 'zod';
import { daysBetween } from '@/utils/BusinessDate';
import { VehicleList } from '@/utils/vehicles';

// Reservation inputs (PRD FR-6.1–6.2). Shared by the service, the action and the booking form, so no
// server-only imports here.

/** The longest stay one booking covers in the MVP (the same limit as the availability search). */
export const MAX_STAY_NIGHTS = 30;

/** Sources a person can enter by hand; `ota` and `import` come from integrations. */
export const MANUAL_SOURCES = ['walk_in', 'phone', 'email', 'direct'] as const;
export const GUARANTEES = ['none', 'card', 'deposit', 'company'] as const;

const stayDates = (value: { arrival: string; departure: string }, ctx: z.RefinementCtx) => {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
  } else if (daysBetween(value.arrival, value.departure) > MAX_STAY_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: `At most ${MAX_STAY_NIGHTS} nights` });
  }
};

// Empty from a form, or `null` when the browser's parsed values are parsed again by the action: both mean none
const specialRequests = z.string().trim().max(1000).transform(value => (value === '' ? null : value)).nullable();
/** A nightly price replacing the quoted one, with the reason (`reservation.override_rate`). */
const override = z.object({
  amount: z.string().trim().regex(/^\d{1,9}(?:\.\d{1,3})?$/),
  reason: z.string().trim().min(3).max(500),
}).nullable();

export const CreateReservationInput = z.object({
  guestId: z.uuid(),
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  source: z.enum(MANUAL_SOURCES),
  guarantee: z.enum(GUARANTEES),
  specialRequests,
  override,
  /** Vehicle details given at booking (FR-26.1); absent or empty for none. */
  vehicles: VehicleList.optional(),
}).superRefine(stayDates);
export type CreateReservationData = z.output<typeof CreateReservationInput>;

/**
 * Modify a confirmed reservation (FR-6.3). `version` is the one the user saw: a stale edit fails with
 * VERSION_CONFLICT. Without `override`, nights kept on the same type, plan and occupancy keep their price.
 */
export const ModifyReservationInput = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  guarantee: z.enum(GUARANTEES),
  specialRequests,
  override,
}).superRefine(stayDates);
export type ModifyReservationData = z.output<typeof ModifyReservationInput>;

/**
 * Move the departure of a guest in the house (FR-8.5): earlier or later than booked, from tomorrow on
 * (leaving today is a check-out). `keepRate` sells the extra nights at the stay's last night's price
 * instead of the plan's, with the reason (`reservation.override_rate`); null for the plan's price.
 */
export const ChangeDepartureInput = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  departure: z.iso.date(),
  keepRate: z.object({ reason: z.string().trim().min(3).max(500) }).nullable().default(null),
});
export type ChangeDepartureData = z.output<typeof ChangeDepartureInput>;

/** Cancel (FR-6.4) with a reason. Waiving the policy's fee needs `reservation.override_rate`. */
export const CancelReservationInput = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  reason: z.string().trim().min(3).max(500),
  waiveFee: z.boolean(),
});
export type CancelReservationData = z.output<typeof CancelReservationInput>;

/** Mark a no-show by hand (FR-6.5), from the arrival day on. */
export const NoShowInput = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  waiveFee: z.boolean(),
});
export type NoShowData = z.output<typeof NoShowInput>;

/** The confirmation number prefix for a property: the first three letters of its slug (`pokhara` → `POK`). */
export function confirmationPrefix(slug: string): string {
  return slug.replace(/[^a-z]/gi, '').toUpperCase().padEnd(3, 'X').slice(0, 3);
}

/** Put a reservation in a room from `from` (null: from arrival, or today for a stay in progress) to departure. */
export const AssignRoomInput = z.object({ reservationId: z.uuid(), roomId: z.uuid(), from: z.iso.date().nullable() });
export type AssignRoomData = z.output<typeof AssignRoomInput>;

export const UnassignRoomInput = z.object({ reservationId: z.uuid(), from: z.iso.date().nullable() });
export type UnassignRoomData = z.output<typeof UnassignRoomInput>;

/** Assign rooms to a day's arrivals (FR-7.3). */
export const AutoAssignInput = z.object({ date: z.iso.date() });
export type AutoAssignData = z.output<typeof AutoAssignInput>;

export const BLOCK_TYPES = ['out_of_order', 'out_of_service'] as const;
const MAX_BLOCK_NIGHTS = 365;

/** Block a room for `[from, to)` with a reason (FR-3.3). */
export const CreateBlockInput = z.object({
  roomId: z.uuid(),
  type: z.enum(BLOCK_TYPES),
  from: z.iso.date(),
  to: z.iso.date(),
  reason: z.string().trim().min(3).max(500),
}).superRefine((value, ctx) => {
  if (value.to <= value.from) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'After the start' });
  } else if (daysBetween(value.from, value.to) > MAX_BLOCK_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_BLOCK_NIGHTS} nights` });
  }
});
export type CreateBlockData = z.output<typeof CreateBlockInput>;

export const RemoveBlockInput = z.object({ id: z.uuid() });
export type RemoveBlockData = z.output<typeof RemoveBlockInput>;

/**
 * A sale made on an OTA (Unit 9.4): the reservation keeps the OTA's price for each night, records the
 * OTA's booking reference, and is not held to rate restrictions (the OTA sold it before any close reached
 * it). Room capacity and occupancy limits still apply.
 */
export type ChannelSale = { channelRef: string; channel: string; nights: ReadonlyMap<string, bigint>; reason: string };

/** Quote problems an OTA sale is still refused for: the room can't hold the guests. */
export const channelBlocks = (problem: { reason: string }) => problem.reason === 'occupancy';

// Group blocks (Unit 12.1, PRD FR-24.1, ADR-037)

/** The longest a group block runs, and the most room types and deposits it has. */
export const MAX_GROUP_NIGHTS = 60;
const MAX_GROUP_ROOM_TYPES = 20;
export const MAX_GROUP_DEPOSITS = 12;

const money = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,3})?$/);
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value)).nullable();
const optionalEmail = z.union([z.literal(''), z.email().max(254)]).transform(value => (value === '' ? null : value.toLowerCase())).nullable();

/**
 * One room type of a block: the group's nightly price and the rooms held on each night of the block, in
 * order from the arrival (`counts.length` is the block's nights).
 */
const GroupRoomsInput = z.object({
  roomTypeId: z.uuid(),
  rate: money,
  counts: z.array(z.number().int().min(0).max(999)).min(1).max(MAX_GROUP_NIGHTS),
});

const groupFields = {
  name: z.string().trim().min(2).max(120),
  ratePlanId: z.uuid(),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  releaseDate: z.iso.date(),
  contactName: optionalText(120),
  contactEmail: optionalEmail,
  contactPhone: optionalText(40),
  notes: optionalText(2000),
  rooms: z.array(GroupRoomsInput).min(1).max(MAX_GROUP_ROOM_TYPES),
};

const groupRules = (value: { arrival: string; departure: string; releaseDate: string; rooms: z.output<typeof GroupRoomsInput>[] }, ctx: z.RefinementCtx) => {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
    return;
  }
  const nights = daysBetween(value.arrival, value.departure);
  if (nights > MAX_GROUP_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: `At most ${MAX_GROUP_NIGHTS} nights` });
    return;
  }
  if (value.releaseDate >= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['releaseDate'], message: 'Before the arrival' });
  }
  value.rooms.forEach((room, i) => {
    if (room.counts.length !== nights) {
      ctx.addIssue({ code: 'custom', path: ['rooms', i, 'counts'], message: 'One count per night' });
    }
    if (value.rooms.findIndex(r => r.roomTypeId === room.roomTypeId) !== i) {
      ctx.addIssue({ code: 'custom', path: ['rooms', i, 'roomTypeId'], message: 'Once per room type' });
    }
  });
  if (value.rooms.every(room => room.counts.every(count => count === 0))) {
    ctx.addIssue({ code: 'custom', path: ['rooms'], message: 'At least one room' });
  }
};

export const CreateGroupBlockInput = z.object(groupFields).superRefine(groupRules);
export type CreateGroupBlockData = z.output<typeof CreateGroupBlockInput>;

/**
 * The whole block as it should be: changed counts hold or give back rooms, a count never below what the
 * group's reservations use. Once released, only the name, contact and notes change.
 */
export const UpdateGroupBlockInput = z.object({ id: z.uuid(), version: z.number().int().min(1), ...groupFields }).superRefine(groupRules);
export type UpdateGroupBlockData = z.output<typeof UpdateGroupBlockInput>;

/** Give back the rooms nobody picked up now, before the release date. */
export const ReleaseGroupBlockInput = z.object({ id: z.uuid(), version: z.number().int().min(1) });
export type ReleaseGroupBlockData = z.output<typeof ReleaseGroupBlockInput>;

/** The deposit schedule, replaced as a whole: what the group owes by each date. */
export const SaveGroupDepositsInput = z.object({
  blockId: z.uuid(),
  version: z.number().int().min(1),
  deposits: z.array(z.object({ dueDate: z.iso.date(), amount: money, label: optionalText(80) })).max(MAX_GROUP_DEPOSITS),
}).superRefine((value, ctx) => {
  value.deposits.forEach((deposit, i) => {
    if (value.deposits.findIndex(d => d.dueDate === deposit.dueDate) !== i) {
      ctx.addIssue({ code: 'custom', path: ['deposits', i, 'dueDate'], message: 'One deposit per date' });
    }
  });
});
export type SaveGroupDepositsData = z.output<typeof SaveGroupDepositsInput>;

/** A named reservation picked up from a block (the rooming list): its nights come from the block's rooms. */
export const PickUpInput = z.object({
  blockId: z.uuid(),
  guestId: z.uuid(),
  roomTypeId: z.uuid(),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  source: z.enum(MANUAL_SOURCES),
  guarantee: z.enum(GUARANTEES),
  specialRequests,
}).superRefine((value, ctx) => {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
  }
});
export type PickUpData = z.output<typeof PickUpInput>;

// Vehicle details (Unit 14.1, FR-26.1): the shared rules live in @/utils/vehicles (the check-in form uses them too)

/** Replace a stay's vehicles with this list (empty removes them all), until it is checked out. */
export const SaveVehiclesInput = z.object({ reservationId: z.uuid(), vehicles: VehicleList });
export type SaveVehiclesData = z.output<typeof SaveVehiclesInput>;
