import * as z from 'zod';
import { percentOf } from '@/utils/money';

// Inputs and pure rules of the channel actions (Units 9.1–9.2).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/**
 * Connect the property to a channel manager, or change an existing connection: the partner's property ID,
 * sandbox or live, and the API key. The key is write-only; blank keeps the stored one. The fake channel
 * takes no key and only runs in test mode.
 */
export const ConnectChannelInput = z.object({
  provider: z.enum(['channex', 'fake']),
  testMode: z.boolean(),
  partnerPropertyId: z.string().trim().min(1).max(100).regex(/^[\w-]+$/),
  apiKey: z.preprocess(blankToNull, z.string().trim().min(16).max(200).regex(/^\S+$/).nullable().default(null)),
});
export type ConnectChannelData = z.output<typeof ConnectChannelInput>;

/** Check a connection again now, read its catalogue again, or disconnect it. */
export const ChannelConnectionInput = z.object({ connectionId: z.uuid() });

// Mapping (Unit 9.2) ---------------------------------------------------------------------------------

/** OTA markup bounds in basis points: −50 % to +100 %. */
export const MARKUP_MIN_BPS = -5000;
export const MARKUP_MAX_BPS = 10_000;

/**
 * The price sent to the channel for one night: the StayFlo price with the mapping's markup, rounded half
 * away from zero to a minor unit. Never below one minor unit, so a deep discount can't send a free room.
 */
export function channelPrice(stayfloMinor: bigint, markupBps: number): bigint {
  const price = stayfloMinor + percentOf(stayfloMinor, markupBps);
  return price > 0n ? price : 1n;
}

const code = z.string().trim().min(1).max(100);

/**
 * The whole mapping of one connection, as the sheet shows it: each channel room with the room type it
 * sells (null: not sold), each channel rate with its plan (null: not sold), occupancy and markup.
 */
export const SaveMappingInput = z.object({
  connectionId: z.uuid(),
  rooms: z.array(z.object({ channelRoomCode: code, roomTypeId: z.uuid().nullable() })).max(200),
  rates: z.array(z.object({
    channelRateCode: code,
    ratePlanId: z.uuid().nullable(),
    occupancy: z.number().int().min(1).max(20),
    markupBps: z.number().int().min(MARKUP_MIN_BPS).max(MARKUP_MAX_BPS),
    active: z.boolean(),
  })).max(500),
});
export type SaveMappingData = z.output<typeof SaveMappingInput>;

/** Start or stop syncing a mapped connection. */
export const ChannelStatusInput = z.object({ connectionId: z.uuid(), status: z.enum(['active', 'paused']) });

export type MappingProblem
  = | 'unknown_code' // not in the partner's catalogue
    | 'room_type_inactive'
    | 'room_type_twice' // two channel rooms would sell the same rooms
    | 'room_unmapped' // a rate of a channel room that sells nothing
    | 'plan_inactive'
    | 'parent_not_pushable' // a derived plan whose parent can't be priced
    | 'currency_mismatch'
    | 'occupancy_not_offered' // the channel rate has no price for that many guests
    | 'occupancy_too_high'; // more guests than the room type takes

type CatalogShape = { rooms: { code: string }[]; rates: { code: string; roomCode: string; currency: string | null; occupancies: number[] }[] };
type RoomTypeFacts = { id: string; isActive: boolean; maxOccupancy: number };
type PlanFacts = { id: string; isActive: boolean; parentId: string | null };

/**
 * Checks a mapping against the partner's catalogue and the property's room types and plans. Returns the
 * problems keyed like the form's fields (`rooms.2.roomTypeId`, `rates.0.ratePlanId`, `rates.0.occupancy`).
 * Unmapped rows (null) are fine; they just aren't sold.
 */
export function mappingProblems(
  input: Pick<SaveMappingData, 'rooms' | 'rates'>,
  facts: { catalog: CatalogShape; currency: string; roomTypes: RoomTypeFacts[]; plans: PlanFacts[] },
): Record<string, MappingProblem[]> {
  const problems: Record<string, MappingProblem[]> = {};
  const flag = (field: string, problem: MappingProblem) => {
    (problems[field] ??= []).push(problem);
  };
  const roomTypes = new Map(facts.roomTypes.map(type => [type.id, type]));
  const plans = new Map(facts.plans.map(plan => [plan.id, plan]));
  const pushable = (planId: string, depth = 0): boolean => {
    const plan = plans.get(planId);
    return Boolean(plan?.isActive) && (plan!.parentId === null || (depth < 5 && pushable(plan!.parentId, depth + 1)));
  };

  const soldAs = new Map<string, string>(); // channel room code → room type
  const seen = new Set<string>();
  input.rooms.forEach((room, i) => {
    const field = `rooms.${i}.roomTypeId`;
    if (!facts.catalog.rooms.some(r => r.code === room.channelRoomCode)) {
      flag(field, 'unknown_code');
      return;
    }
    if (room.roomTypeId === null) {
      return;
    }
    if (!roomTypes.get(room.roomTypeId)?.isActive) {
      flag(field, 'room_type_inactive');
    } else if (seen.has(room.roomTypeId)) {
      flag(field, 'room_type_twice');
    }
    seen.add(room.roomTypeId);
    soldAs.set(room.channelRoomCode, room.roomTypeId);
  });

  input.rates.forEach((rate, i) => {
    const offered = facts.catalog.rates.find(r => r.code === rate.channelRateCode);
    if (!offered) {
      flag(`rates.${i}.ratePlanId`, 'unknown_code');
      return;
    }
    if (rate.ratePlanId === null) {
      return;
    }
    const roomTypeId = soldAs.get(offered.roomCode);
    const plan = plans.get(rate.ratePlanId);
    if (!roomTypeId) {
      flag(`rates.${i}.ratePlanId`, 'room_unmapped');
    } else if (!plan?.isActive) {
      flag(`rates.${i}.ratePlanId`, 'plan_inactive');
    } else if (plan.parentId && !pushable(plan.parentId)) {
      flag(`rates.${i}.ratePlanId`, 'parent_not_pushable');
    } else if (offered.currency && offered.currency !== facts.currency) {
      flag(`rates.${i}.ratePlanId`, 'currency_mismatch');
    }
    if (offered.occupancies.length > 0 && !offered.occupancies.includes(rate.occupancy)) {
      flag(`rates.${i}.occupancy`, 'occupancy_not_offered');
    } else if (roomTypeId && rate.occupancy > (roomTypes.get(roomTypeId)?.maxOccupancy ?? 0)) {
      flag(`rates.${i}.occupancy`, 'occupancy_too_high');
    }
  });
  return problems;
}

/** For the connection card: mapped rates still on the channel, out of the channel's rates, and mappings to codes it dropped. */
export function mappingSummary(mapping: { catalog: { rates: unknown[] } | null; rooms: { broken: boolean }[]; rates: { broken: boolean; active: boolean }[] }) {
  return {
    read: mapping.catalog !== null,
    mapped: mapping.rates.filter(rate => !rate.broken && rate.active).length,
    total: mapping.catalog?.rates.length ?? 0,
    broken: mapping.rooms.filter(room => room.broken).length + mapping.rates.filter(rate => rate.broken).length,
  };
}

// OTA bookings (Unit 9.4) ------------------------------------------------------------------------------

/** Why an OTA booking waits for staff (channel_booking.reason). */
export const ATTENTION_REASONS = [
  'sold_out',
  'unmapped_room',
  'unmapped_rate',
  'occupancy',
  'plan_unavailable',
  'room_type_unavailable',
  'arrival_passed',
  'beyond_horizon',
  'in_house',
  'not_confirmed',
  'no_rooms',
  'currency_mismatch',
  'unreadable',
] as const;

/** One OTA booking revision in the queue: apply it again, decline it, or show its guest's contact. */
export const ChannelBookingInput = z.object({ id: z.uuid() });

/** Book every room of a waiting OTA booking as another room type and plan, at the OTA's prices. */
export const BookChannelAsInput = z.object({ id: z.uuid(), roomTypeId: z.uuid(), ratePlanId: z.uuid() });

const why = z.string().trim().min(3).max(500);

/** Book a waiting OTA booking past capacity (`reservation.overbook`), or decline it; both need a reason. */
export const ChannelBookingReasonInput = z.object({ id: z.uuid(), reason: why });
