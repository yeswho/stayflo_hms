'use server';

import { action } from '@/server/action';
import {
  BulkAddRoomsInput,
  CreateRoomInput,
  CreateRoomTypeInput,
  SetActiveInput,
  SetHkStatusInput,
  SetOverbookAllowanceInput,
  UpdateRoomInput,
  UpdateRoomTypeInput,
} from './model';
import * as inventory from './service/inventory';
import * as rooms from './service/rooms';
import * as status from './service/status';

// Rooms page (/dashboard/[propertySlug]/settings/rooms): GM and org admin only (inventory.manage).
// Inventory page (/dashboard/[propertySlug]/inventory): overbooking needs rates.manage (PRD §3).

export const createRoomType = action(
  { name: 'room_type.create', scope: 'property', permission: 'inventory.manage', input: CreateRoomTypeInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.createRoomType(ctx, tx, input, audit),
);

export const updateRoomType = action(
  { name: 'room_type.update', scope: 'property', permission: 'inventory.manage', input: UpdateRoomTypeInput },
  ({ ctx, tx, input, audit }) => rooms.updateRoomType(ctx, tx, input, audit),
);

export const setRoomTypeActive = action(
  { name: 'room_type.set_active', scope: 'property', permission: 'inventory.manage', input: SetActiveInput },
  ({ ctx, tx, input, audit }) => rooms.setRoomTypeActive(ctx, tx, input, audit),
);

export const createRoom = action(
  { name: 'room.create', scope: 'property', permission: 'inventory.manage', input: CreateRoomInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.createRoom(ctx, tx, input, audit),
);

export const bulkAddRooms = action(
  { name: 'room.bulk_add', scope: 'property', permission: 'inventory.manage', input: BulkAddRoomsInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rooms.bulkAddRooms(ctx, tx, input, audit),
);

export const updateRoom = action(
  { name: 'room.update', scope: 'property', permission: 'inventory.manage', input: UpdateRoomInput },
  ({ ctx, tx, input, audit }) => rooms.updateRoom(ctx, tx, input, audit),
);

export const setRoomActive = action(
  { name: 'room.set_active', scope: 'property', permission: 'inventory.manage', input: SetActiveInput },
  ({ ctx, tx, input, audit }) => rooms.setRoomActive(ctx, tx, input, audit),
);

export const setOverbookAllowance = action(
  { name: 'inventory.set_overbook_allowance', scope: 'property', permission: 'rates.manage', input: SetOverbookAllowanceInput },
  ({ ctx, tx, input, audit }) => inventory.setOverbookAllowance(ctx, tx, input, audit),
);

// Housekeeping board (/dashboard/[propertySlug]/housekeeping, Unit 3.1)
export const setHkStatus = action(
  { name: 'room.set_hk_status', scope: 'property', permission: 'hk.update_status', input: SetHkStatusInput },
  ({ ctx, tx, input, audit }) => status.setHkStatus(ctx, tx, input, audit),
);
