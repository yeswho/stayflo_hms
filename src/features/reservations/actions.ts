'use server';

import type { ModificationPreview } from './service/change';
import { action } from '@/server/action';
import { withTenant } from '@/server/db';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';
import { AssignRoomInput, AutoAssignInput, CancelReservationInput, CreateBlockInput, CreateReservationInput, ModifyReservationInput, NoShowInput, RemoveBlockInput, UnassignRoomInput } from './model';
import { cancelReservation as cancel, modifyReservation as modify, markNoShow as noShow, previewIn } from './service/change';
import { createReservation as create } from './service/create';
import * as rooms from './service/rooms';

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
