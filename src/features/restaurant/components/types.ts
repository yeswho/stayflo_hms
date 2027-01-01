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

/** A guest QR call (Unit 5.5): the room token stands in for the property; no Clerk session. */
export type GuestAction = (call: { token: string; input: unknown; idempotencyKey?: string }) => Promise<ActionResult<unknown>>;

/** What the room page gives a guest: verify the stay, order, and cancel an order still waiting. */
export type GuestActions = { verify: GuestAction; place: GuestAction; cancel: GuestAction };

/** Food cost on the menu (Unit 15.5): each dish with a recipe, a portion's cost and its share of the price. */
export type MenuFoodCost = {
  costs: Record<string, { costMinor: string; foodCostBps: number | null; incomplete: boolean }>;
  recipesHref: string;
};
