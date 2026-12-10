import type { MenuCategoryView, MenuChargeCodeView, MenuItemView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';

// Props shared by the menu settings components (Unit 5.2).

export type { MenuCategoryView, MenuChargeCodeView, MenuItemView };

export type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/** The property every call is bound to (the URL's slug and the id the page was rendered with). */
export type PropertyRef = { propertySlug: string; propertyId: string };

/** Editing the menu (menu.manage). */
export type MenuActions = {
  createCategory: PropertyAction;
  updateCategory: PropertyAction;
  setCategoryActive: PropertyAction;
  createItem: PropertyAction;
  updateItem: PropertyAction;
  setItemActive: PropertyAction;
};
