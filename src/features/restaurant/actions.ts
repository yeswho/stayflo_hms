'use server';

import { action } from '@/server/action';
import { CreateMenuCategoryInput, CreateMenuItemInput, SetAvailabilityInput, SetMenuActiveInput, UpdateMenuCategoryInput, UpdateMenuItemInput } from './model';
import * as menu from './service/menu';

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
