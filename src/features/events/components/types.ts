import type { ActionCall, ActionResult } from '@/server/action';

export type PropertyRef = { propertySlug: string; propertyId: string };

export type PropertyAction<T = unknown> = (call: ActionCall<'property'>) => Promise<ActionResult<T>>;

export type VenueActions = { create: PropertyAction; update: PropertyAction; setActive: PropertyAction };

export type EventActions = {
  create: PropertyAction<{ id: string; eventNo: number; version: number }>;
  update: PropertyAction<{ id: string; eventNo: number; version: number }>;
};
