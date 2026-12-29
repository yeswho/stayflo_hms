import type { BookingChoices, ReservationDetail, RoomBlockRow, RoomChoice } from '../queries';
import type { ModificationPreview } from '../service/change';
import type { DeparturePreview } from '../service/stay';
import type { ActionCall, ActionResult } from '@/server/action';

export type { BookingChoices, DeparturePreview, ModificationPreview, ReservationDetail, RoomBlockRow, RoomChoice };

export type PropertyRef = { propertySlug: string; propertyId: string };

export type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/** The room type and plan chosen in the availability panel, priced for the searched stay. */
export type BookingOffer = {
  roomType: { id: string; code: string; name: string };
  plan: { id: string; code: string; name: string; mealPlan: string; taxInclusive: boolean };
  nights: number;
  totalMinor: bigint;
};

export type BookingStay = { arrival: string; departure: string; adults: number; children: number };
