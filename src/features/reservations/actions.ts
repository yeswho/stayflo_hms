'use server';

import type { RoomChoice, VehicleView } from './queries';
import type { ModificationPreview } from './service/change';
import type { DeparturePreview } from './service/stay';
import { z } from 'zod';
import { action } from '@/server/action';
import { withTenant } from '@/server/db';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';
import { AssignRoomInput, AutoAssignInput, CancelReservationInput, ChangeDepartureInput, CreateBlockInput, CreateGroupBlockInput, CreateReservationInput, ModifyReservationInput, NoShowInput, PickUpInput, ReleaseGroupBlockInput, RemoveBlockInput, SaveGroupDepositsInput, SaveVehiclesInput, UnassignRoomInput, UpdateGroupBlockInput } from './model';
import { getGuestLastVehicles, getRoomChoices } from './queries';
import { cancelReservation as cancel, modifyReservation as modify, markNoShow as noShow, previewIn } from './service/change';
import { createReservation as create } from './service/create';
import * as groups from './service/groups';
import * as rooms from './service/rooms';
import { changeDeparture as moveDeparture, previewDepartureIn } from './service/stay';
import { saveVehicles as replaceVehicles } from './service/vehicles';

// Reservations (/dashboard/[propertySlug]/reservations). Overriding the rate or waiving a fee needs
// reservation.override_rate as well, checked in the services (PRD §3).

export const createReservation = action(
  { name: 'reservation.create', scope: 'property', permission: 'reservation.create', input: CreateReservationInput, idempotent: true },
  ({ ctx, tx, input, audit }) => create(ctx, tx, input, audit),
);

export const modifyReservation = action(
  { name: 'reservation.modify', scope: 'property', permission: 'reservation.modify', input: ModifyReservationInput, idempotent: true },
  ({ ctx, tx, input, audit }) => modify(ctx, tx, input, audit),
);

export const cancelReservation = action(
  { name: 'reservation.cancel', scope: 'property', permission: 'reservation.cancel', input: CancelReservationInput, idempotent: true },
  ({ ctx, tx, input, audit }) => cancel(ctx, tx, input, audit),
);

export const markNoShow = action(
  { name: 'reservation.no_show', scope: 'property', permission: 'reservation.no_show', input: NoShowInput, idempotent: true },
  ({ ctx, tx, input, audit }) => noShow(ctx, tx, input, audit),
);

/**
 * Earlier or later departure of a guest in the house (Unit 2.7, FR-8.5). Keeping the current rate for the
 * extra nights needs reservation.override_rate as well.
 */
export const changeDeparture = action(
  { name: 'reservation.change_departure', scope: 'property', permission: 'reservation.modify', input: ChangeDepartureInput, idempotent: true },
  ({ ctx, tx, input, audit }) => moveDeparture(ctx, tx, input, audit),
);

// Rooms (Unit 2.4): placing guests needs room.assign; blocks need room.block (PRD §3).

export const assignRoom = action(
  { name: 'reservation.assign_room', scope: 'property', permission: 'room.assign', input: AssignRoomInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.assignRoom(ctx, tx, input, audit),
);

export const unassignRoom = action(
  { name: 'reservation.unassign_room', scope: 'property', permission: 'room.assign', input: UnassignRoomInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.unassignRoom(ctx, tx, input, audit),
);

export const autoAssignRooms = action(
  { name: 'reservation.auto_assign', scope: 'property', permission: 'room.assign', input: AutoAssignInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.autoAssign(ctx, tx, input, audit),
);

export const createRoomBlock = action(
  { name: 'room.block', scope: 'property', permission: 'room.block', input: CreateBlockInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.createBlock(ctx, tx, input, audit),
);

export const removeRoomBlock = action(
  { name: 'room.unblock', scope: 'property', permission: 'room.block', input: RemoveBlockInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.removeBlock(ctx, tx, input, audit),
);

/**
 * The edit sheet's review step: what a modification would change, without saving. A read, so not an
 * `action()`; null without `reservation.modify` or for input that doesn't parse.
 */
export async function previewModification(propertySlug: string, input: unknown): Promise<ModificationPreview | null> {
  const parsed = ModifyReservationInput.safeParse(input);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'reservation.modify')) {
    return null;
  }
  return withTenant(ctx, tx => previewIn(tx, ctx, parsed.data));
}

/**
 * The departure sheet's review step: the nights a new departure adds or gives up, at the plan's price and
 * at the current rate, without saving. A read, so not an `action()`; null without `reservation.modify` or
 * for input that doesn't parse.
 */
export async function previewDeparture(propertySlug: string, input: unknown): Promise<DeparturePreview | null> {
  const parsed = ChangeDepartureInput.safeParse(input);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'reservation.modify')) {
    return null;
  }
  return withTenant(ctx, tx => previewDepartureIn(tx, ctx, parsed.data));
}

const WalkInRoomsInput = z.object({ roomTypeId: z.uuid(), departure: z.iso.date() });

/**
 * The rooms of a type and whether each is free from the business date to `departure`, for a walk-in that
 * has no reservation yet (Unit 2.7). A read, so not an `action()`; null without `room.assign` or for input
 * that doesn't parse.
 */
export async function lookupWalkInRooms(propertySlug: string, input: unknown): Promise<RoomChoice[] | null> {
  const parsed = WalkInRoomsInput.safeParse(input);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'room.assign') || parsed.data.departure <= ctx.businessDate) {
    return null;
  }
  // No reservation holds anything yet: the nil id matches none
  return getRoomChoices(ctx, { id: '00000000-0000-0000-0000-000000000000', ...parsed.data }, ctx.businessDate);
}

const StayRoomsInput = z.object({ reservationId: z.uuid(), roomTypeId: z.uuid(), departure: z.iso.date() });

/**
 * The rooms of a stay's type for checking it in from the front-desk board (Unit 2.8), from the business
 * date: read-only and not an action, like lookupWalkInRooms. The check-in action checks the room again.
 */
export async function lookupStayRooms(propertySlug: string, input: unknown): Promise<RoomChoice[] | null> {
  const parsed = StayRoomsInput.safeParse(input);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'frontdesk.checkin') || parsed.data.departure <= ctx.businessDate) {
    return null;
  }
  const { reservationId, ...stay } = parsed.data;
  return getRoomChoices(ctx, { id: reservationId, ...stay }, ctx.businessDate);
}

// Group blocks (Unit 12.1, FR-24.1): holding, changing and releasing a group's rooms and its deposit schedule
// need group_block.manage; adding a named reservation to a block is booking (reservation.create).

export const createGroupBlock = action(
  { name: 'group_block.create', scope: 'property', permission: 'group_block.manage', input: CreateGroupBlockInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.createGroupBlock(ctx, tx, input, audit),
);

export const updateGroupBlock = action(
  { name: 'group_block.update', scope: 'property', permission: 'group_block.manage', input: UpdateGroupBlockInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.updateGroupBlock(ctx, tx, input, audit),
);

export const releaseGroupBlock = action(
  { name: 'group_block.release', scope: 'property', permission: 'group_block.manage', input: ReleaseGroupBlockInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.releaseGroupBlock(ctx, tx, input, audit),
);

export const saveGroupDeposits = action(
  { name: 'group_block.save_deposits', scope: 'property', permission: 'group_block.manage', input: SaveGroupDepositsInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.saveGroupDeposits(ctx, tx, input, audit),
);

export const pickUpReservation = action(
  { name: 'reservation.pick_up', scope: 'property', permission: 'reservation.create', input: PickUpInput, idempotent: true },
  ({ ctx, tx, input, audit }) => groups.pickUpReservation(ctx, tx, input, audit),
);

// Vehicle details (Unit 14.1, FR-26.1): changing a stay's vehicles is changing the stay (reservation.modify).

export const saveVehicles = action(
  { name: 'reservation.vehicles.save', scope: 'property', permission: 'reservation.modify', input: SaveVehiclesInput, idempotent: true },
  ({ ctx, tx, input, audit }) => replaceVehicles(ctx, tx, input, audit),
);

/**
 * The vehicles of a guest's latest stay at the property, offered (never added by itself) when booking them
 * again. A read, so not an `action()`; null without `reservation.create` or for input that doesn't parse.
 */
export async function lookupGuestVehicles(propertySlug: string, guestId: unknown): Promise<VehicleView[] | null> {
  const parsed = z.uuid().safeParse(guestId);
  if (typeof propertySlug !== 'string' || !parsed.success) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch {
    return null;
  }
  if (!can(ctx, 'reservation.create')) {
    return null;
  }
  return getGuestLastVehicles(ctx, parsed.data);
}
