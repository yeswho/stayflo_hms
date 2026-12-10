'use server';

import { action } from '@/server/action';
import { CancelKitchenOrderInput, CreateMenuCategoryInput, CreateMenuItemInput, KitchenOrderRef, PlaceKitchenOrderInput, RotateRoomQrInput, SetAvailabilityInput, SetMenuActiveInput, UpdateMenuCategoryInput, UpdateMenuItemInput } from './model';
import * as kitchen from './service/kitchen';
import * as menu from './service/menu';
import * as orders from './service/orders';
import * as qr from './service/qr';

// Menu settings (/dashboard/[propertySlug]/settings/menu, Unit 5.2). menu.manage edits the menu;
// menu.availability (kitchen, FOM) only marks items sold out (PRD §3).

const manage = { scope: 'property', permission: 'menu.manage', idempotent: true } as const;

export const createMenuCategory = action(
  { name: 'menu_category.create', ...manage, input: CreateMenuCategoryInput },
  ({ ctx, tx, input, audit }) => menu.createCategory(ctx, tx, input, audit),
);

export const updateMenuCategory = action(
  { name: 'menu_category.update', ...manage, input: UpdateMenuCategoryInput },
  ({ ctx, tx, input, audit }) => menu.updateCategory(ctx, tx, input, audit),
);

export const setMenuCategoryActive = action(
  { name: 'menu_category.set_active', scope: 'property', permission: 'menu.manage', input: SetMenuActiveInput },
  ({ ctx, tx, input, audit }) => menu.setCategoryActive(ctx, tx, input, audit),
);

export const createMenuItem = action(
  { name: 'menu_item.create', ...manage, input: CreateMenuItemInput },
  ({ ctx, tx, input, audit }) => menu.createItem(ctx, tx, input, audit),
);

export const updateMenuItem = action(
  { name: 'menu_item.update', ...manage, input: UpdateMenuItemInput },
  ({ ctx, tx, input, audit }) => menu.updateItem(ctx, tx, input, audit),
);

export const setMenuItemActive = action(
  { name: 'menu_item.set_active', scope: 'property', permission: 'menu.manage', input: SetMenuActiveInput },
  ({ ctx, tx, input, audit }) => menu.setItemActive(ctx, tx, input, audit),
);

export const setMenuItemAvailability = action(
  { name: 'menu_item.set_availability', scope: 'property', permission: 'menu.availability', input: SetAvailabilityInput },
  ({ ctx, tx, input, audit }) => menu.setAvailability(ctx, tx, input, audit),
);

// Room QR codes (/dashboard/[propertySlug]/settings/room-qr, Unit 5.3)
export const rotateRoomQr = action(
  { name: 'room_qr.rotate', scope: 'property', permission: 'room_qr.manage', input: RotateRoomQrInput },
  ({ ctx, tx, input, audit }) => qr.rotateRoomQr(ctx, tx, input, audit),
);

// Room-service orders (Unit 5.4): staff order for an in-house guest; billed when delivered (Unit 5.7)
export const placeKitchenOrder = action(
  { name: 'kitchen_order.place', scope: 'property', permission: 'kot.order', idempotent: true, input: PlaceKitchenOrderInput },
  ({ ctx, tx, input, audit }) => orders.placeStaffOrder(ctx, tx, input, audit),
);

// The kitchen display (/dashboard/[propertySlug]/kitchen, Unit 5.6). Idempotent, so a network retry replays
// the first answer instead of meeting the ticket's new status.

export const startKitchenOrder = action(
  { name: 'kitchen_order.start', scope: 'property', permission: 'kot.prepare', idempotent: true, input: KitchenOrderRef },
  ({ ctx, tx, input, audit }) => kitchen.startOrder(ctx, tx, input.orderId, audit),
);

export const markKitchenOrderReady = action(
  { name: 'kitchen_order.ready', scope: 'property', permission: 'kot.prepare', idempotent: true, input: KitchenOrderRef },
  ({ ctx, tx, input, audit }) => kitchen.markReady(ctx, tx, input.orderId, audit),
);

export const cancelKitchenOrder = action(
  { name: 'kitchen_order.cancel', scope: 'property', permission: 'kot.cancel', idempotent: true, input: CancelKitchenOrderInput },
  ({ ctx, tx, input, audit }) => kitchen.cancelOrder(ctx, tx, input, audit),
);

// The waiter's screen (/dashboard/[propertySlug]/waiter, Unit 5.7): delivering bills the stay's folio.
export const deliverKitchenOrder = action(
  { name: 'kitchen_order.deliver', scope: 'property', permission: 'kot.deliver', idempotent: true, input: KitchenOrderRef },
  ({ ctx, tx, input, audit }) => kitchen.deliverOrder(ctx, tx, input.orderId, audit),
);
