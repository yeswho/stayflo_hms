import type { ActionCall, ActionResult } from '@/server/action';

// Serializable rows the rooms page passes from the server to its client components.

export type RoomTypeRow = {
  id: string;
  code: string;
  name: string;
  baseOccupancy: number;
  maxOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  sort: number;
  isActive: boolean;
};

export type RoomRow = {
  id: string;
  number: string;
  floor: string | null;
  roomTypeId: string;
  features: string[];
  isActive: boolean;
};

export type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

export type RoomActions = {
  createRoomType: PropertyAction;
  updateRoomType: PropertyAction;
  setRoomTypeActive: PropertyAction;
  createRoom: PropertyAction;
  bulkAddRooms: PropertyAction;
  updateRoom: PropertyAction;
  setRoomActive: PropertyAction;
};

/** The property every call is bound to (the URL's slug and the id the page was rendered with). */
export type PropertyRef = { propertySlug: string; propertyId: string };

/** One night of one room type on the inventory page (absent when the night isn't materialized). */
export type InventoryNight = { physical: number; outOfOrder: number; sold: number; allowance: number };

/** The inventory page's grid: active room types and their counters for a window of nights. */
export type InventoryGridData = {
  from: string;
  nights: string[];
  horizonEnd: string;
  types: { id: string; code: string; name: string; nights: Record<string, InventoryNight> }[];
};
