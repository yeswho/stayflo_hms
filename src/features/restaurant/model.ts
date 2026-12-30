import * as z from 'zod';

// Menu inputs (Unit 5.2, PRD FR-20.2). Prices arrive as a decimal string and become minor units in the
// property's currency in the service. The DB checks mirror these rules (migrations/0059).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

/** A positive price as typed: `"450"`, `"325.50"` (decimals checked against the currency when converted). */
const PRICE = /^\d{1,9}(?:\.\d{1,3})?$/;
const price = z.string().trim().regex(PRICE).refine(value => !/^0+(?:\.0+)?$/.test(value), 'Above 0');
const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().min(1).max(max).nullable().default(null));
const sort = z.number().int().min(0).max(9999).default(0);

const MENU_CATEGORY_KINDS = ['room_service', 'catering'] as const;

const categoryFields = z.object({
  name: z.string().trim().min(1).max(60),
  nameNe: optionalText(60),
  /** Catering items never show on the guest menu or for room service; they are what event meals use (Unit 14.3). */
  kind: z.enum(MENU_CATEGORY_KINDS).default('room_service'),
  sort,
});

export const CreateMenuCategoryInput = categoryFields;
export type CreateMenuCategoryData = z.infer<typeof CreateMenuCategoryInput>;

export const UpdateMenuCategoryInput = categoryFields.extend({ id: z.uuid() });
export type UpdateMenuCategoryData = z.infer<typeof UpdateMenuCategoryInput>;

const itemFields = z.object({
  categoryId: z.uuid(),
  code: z.preprocess(blankToNull, z.preprocess(upper, z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,11}$/, 'Use 1–12 letters, digits or hyphens').nullable())).default(null),
  name: z.string().trim().min(1).max(80),
  nameNe: optionalText(80),
  description: z.string().trim().max(300).default(''),
  descriptionNe: optionalText(300),
  chargeCodeId: z.uuid(),
  price,
  avgPrepMinutes: z.number().int().min(0).max(240),
  isVeg: z.boolean(),
  sort,
});

export const CreateMenuItemInput = itemFields;
export type CreateMenuItemData = z.infer<typeof CreateMenuItemInput>;

export const UpdateMenuItemInput = itemFields.extend({ id: z.uuid() });
export type UpdateMenuItemData = z.infer<typeof UpdateMenuItemInput>;

export const SetMenuActiveInput = z.object({ id: z.uuid(), active: z.boolean() });
export type SetMenuActiveData = z.infer<typeof SetMenuActiveInput>;

/** Sold out (false) or back on (true): kitchen staff may do this without editing the menu. */
export const SetAvailabilityInput = z.object({ id: z.uuid(), available: z.boolean() });
export type SetAvailabilityData = z.infer<typeof SetAvailabilityInput>;

/** Give a room a new QR code; the printed one stops working at once (FR-20.3). */
export const RotateRoomQrInput = z.object({ roomId: z.uuid() });
export type RotateRoomQrData = z.infer<typeof RotateRoomQrInput>;

/** One line of a room-service order: a menu item, how many, and a note for the kitchen ("no onion"). */
const OrderLine = z.object({
  menuItemId: z.uuid(),
  quantity: z.number().int().min(1).max(50),
  note: z.string().trim().max(200).default(''),
});

/** A staff room-service order for an in-house stay (Unit 5.4, FR-20.7). Guests order through Unit 5.5. */
export const PlaceKitchenOrderInput = z.object({
  reservationId: z.uuid(),
  items: z.array(OrderLine).min(1).max(30),
  note: z.string().trim().max(300).default(''),
});
export type PlaceKitchenOrderData = z.infer<typeof PlaceKitchenOrderInput>;

/**
 * Guest QR limits (ARCHITECTURE §7.4), counted in Postgres over `guest_access_attempt`. Starting values:
 * tune them with real traffic. Windows are in minutes.
 */
export const GUEST_LIMITS = {
  /** Wrong last names per room. */
  verifyPerRoom: { max: 5, minutes: 15 },
  /** Wrong last names from one address, across rooms (someone walking the corridor's codes). */
  verifyPerAddress: { max: 20, minutes: 60 },
  /** Orders per room. */
  ordersPerRoom: { max: 10, minutes: 60 },
} as const;

/** The primary guest's last name, typed by the guest (FR-20.4). */
export const VerifyGuestInput = z.object({ lastName: z.string().trim().min(1).max(100) });

/** A guest's own order from the room QR page: the same lines as a staff order, the stay from the session. */
export const GuestOrderInput = PlaceKitchenOrderInput.omit({ reservationId: true });

/** A guest cancels their own order, only while the kitchen hasn't started it. */
export const GuestCancelInput = z.object({ orderId: z.uuid() });

/** A kitchen ticket to move on (start cooking, mark ready). */
export const KitchenOrderRef = z.object({ orderId: z.uuid() });

/** The kitchen cancels a ticket that isn't delivered yet; the reason is kept and shown to staff. */
export const CancelKitchenOrderInput = z.object({ orderId: z.uuid(), reason: z.string().trim().min(3).max(200) });
