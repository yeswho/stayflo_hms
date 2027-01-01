import * as z from 'zod';

// Inputs of the events feature (Unit 14.2, PRD FR-27.1). Shared by the actions (server) and the forms
// (client), so no server imports here.

export const VENUE_LAYOUTS = ['theatre', 'classroom', 'u_shape', 'boardroom', 'banquet', 'cocktail'] as const;
export type VenueLayout = (typeof VENUE_LAYOUTS)[number];
export const VENUE_CATEGORIES = ['banquet_hall', 'conference_hall', 'meeting_room', 'outdoor', 'other'] as const;
export type VenueCategory = (typeof VENUE_CATEGORIES)[number];
export const EQUIPMENT_PRESETS = [
  'projector',
  'screen',
  'tv_display',
  'led_wall',
  'sound_system',
  'microphone',
  'podium',
  'stage',
  'dance_floor',
  'lighting',
  'whiteboard',
  'flip_chart',
  'conference_table',
  'round_table',
  'chairs',
  'video_conferencing',
  'speakerphone',
  'wifi',
  'air_conditioning',
  'buffet_counter',
  'tent',
  'generator',
] as const;
export type EquipmentPreset = (typeof EQUIPMENT_PRESETS)[number];
export const MAX_VENUE_EQUIPMENT = 40;

/**
 * What a new venue of each kind is usually set up for: the layouts its form asks about first and the
 * equipment it suggests. Every layout and item stays available; this only orders and pre-selects.
 */
export const CATEGORY_SETUP: Record<VenueCategory, { layouts: readonly VenueLayout[]; equipment: readonly EquipmentPreset[] }> = {
  banquet_hall: { layouts: ['banquet', 'cocktail', 'theatre'], equipment: ['stage', 'dance_floor', 'sound_system', 'microphone', 'lighting', 'led_wall', 'round_table', 'chairs', 'buffet_counter', 'air_conditioning', 'generator'] },
  conference_hall: { layouts: ['theatre', 'classroom', 'u_shape', 'banquet'], equipment: ['projector', 'screen', 'sound_system', 'microphone', 'podium', 'stage', 'video_conferencing', 'wifi', 'air_conditioning'] },
  meeting_room: { layouts: ['boardroom', 'u_shape', 'classroom'], equipment: ['projector', 'screen', 'tv_display', 'conference_table', 'whiteboard', 'flip_chart', 'video_conferencing', 'speakerphone', 'wifi', 'air_conditioning'] },
  outdoor: { layouts: ['banquet', 'cocktail', 'theatre'], equipment: ['tent', 'stage', 'dance_floor', 'sound_system', 'microphone', 'lighting', 'round_table', 'chairs', 'buffet_counter', 'generator'] },
  other: { layouts: [], equipment: ['projector', 'screen', 'sound_system', 'microphone', 'wifi'] },
};
export const EVENT_TYPES = ['training', 'meeting', 'conference', 'wedding', 'party', 'other'] as const;
export type EventType = (typeof EVENT_TYPES)[number];
export const EVENT_STATUSES = ['enquiry', 'tentative', 'confirmed', 'completed', 'cancelled', 'lost'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];
export const OPEN_STATUSES = ['enquiry', 'tentative', 'confirmed'] as const satisfies readonly EventStatus[];
export const EVENT_SLOTS = ['half_day', 'full_day', 'evening', 'custom'] as const;
export type EventSlot = (typeof EVENT_SLOTS)[number];

/** What a slot fills in for a new session: start and end, local time (an evening may run past midnight). */
export const SLOT_TIMES: Record<Exclude<EventSlot, 'custom'>, { start: string; end: string }> = {
  half_day: { start: '09:00', end: '13:00' },
  full_day: { start: '09:00', end: '17:00' },
  evening: { start: '18:00', end: '23:00' },
};

export const MAX_EVENT_DAYS = 30;
export const MAX_DAY_SESSIONS = 6;
export const MAX_DAY_MEALS = 8;
export const MAX_EVENT_LINES = 40;
export const MAX_SESSION_EQUIPMENT = 12;
const MAX_EQUIPMENT_QUANTITY = 9999;
export const LINE_KINDS = ['package', 'extra', 'other'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
const AMOUNT_KINDS = ['percent', 'amount'] as const;
export type AmountKind = (typeof AMOUNT_KINDS)[number];
/** Which optional sections of the event screen open by default for a type (FR-27.1); any can be opened. */
export const EXTRAS_OPEN_FOR: readonly EventType[] = ['training', 'meeting', 'conference', 'wedding', 'party'];

const money = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,3})?$/);
const optionalMoney = z.string().trim().transform(v => (v === '' ? null : v)).pipe(money.nullable()).nullable();
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value)).nullable();
const optionalEmail = z.union([z.literal(''), z.email().max(254)]).transform(value => (value === '' ? null : value.toLowerCase())).nullable();
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const isoDate = z.iso.date();
const headcount = z.number().int().min(0).max(10_000);
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;

/** A percentage as typed ("10", "12.5") in basis points, or null when it isn't one. */
export function percentBps(value: string): number | null {
  if (!PERCENT.test(value.trim())) {
    return null;
  }
  const [whole, fraction = ''] = value.trim().split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

/** A percentage of at most 100, or an amount; `positive`: above 0 (a discount), else 0 is allowed (a fee). */
const amountOf = (positive: boolean) => z.object({ kind: z.enum(AMOUNT_KINDS), value: z.string().trim() }).superRefine((v, ctx) => {
  const bps = v.kind === 'percent' ? percentBps(v.value) : null;
  const ok = v.kind === 'percent'
    ? bps !== null && bps <= 10_000 && (!positive || bps > 0)
    : money.safeParse(v.value).success && (!positive || !/^0+(?:\.0+)?$/.test(v.value));
  if (!ok) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: v.kind === 'percent' ? 'A percentage up to 100' : 'An amount' });
  }
});

/** A discount on a line or the whole event (FR-27.3): a percentage or an amount, always with a reason. */
const DiscountInput = amountOf(true).and(z.object({ reason: z.string().trim().min(2).max(200) }));
export type DiscountData = z.output<typeof DiscountInput>;

const capacities = z.partialRecord(z.enum(VENUE_LAYOUTS), z.number().int().min(1).max(10_000));

/** A venue as staff set it up: a layout left out isn't offered; prices are before tax and may be left blank. */
const EquipmentInput = z.object({
  /** A saved item keeps its id, so a fault reported on it stays linked. */
  id: z.uuid().nullable(),
  preset: z.enum(EQUIPMENT_PRESETS).nullable(),
  name: z.string().trim().min(2).max(60).nullable(),
  quantity: z.number().int().min(1).max(999),
}).refine(item => (item.preset === null) !== (item.name === null), { path: ['name'], message: 'A suggested item or a name' });

export const VenueInput = z.object({
  category: z.enum(VENUE_CATEGORIES),
  name: z.string().trim().min(2).max(60),
  nameNe: optionalText(60),
  capacities: capacities.refine(c => Object.keys(c).length > 0, 'At least one layout'),
  halfDay: optionalMoney,
  fullDay: optionalMoney,
  evening: optionalMoney,
  sort: z.number().int().min(0).max(999),
  equipment: z.array(EquipmentInput).max(MAX_VENUE_EQUIPMENT).superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, i) => {
      const key = item.preset ?? `name:${item.name?.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({ code: 'custom', path: [i, 'name'], message: 'twice' });
      }
      seen.add(key);
    });
  }),
});
export type VenueData = z.output<typeof VenueInput>;

export const UpdateVenueInput = VenueInput.extend({ id: z.uuid() });
export const SetVenueActiveInput = z.object({ id: z.uuid(), active: z.boolean() });

/**
 * Shared equipment (Unit 15.6, FR-28.6): what the property owns that moves between venues, and how many. Its
 * Nepali name is optional.
 */
export const EquipmentItemInput = z.object({
  name: z.string().trim().min(2).max(60),
  nameNe: optionalText(60),
  quantity: z.number().int().min(1).max(MAX_EQUIPMENT_QUANTITY),
});
export type EquipmentItemData = z.output<typeof EquipmentItemInput>;
export const UpdateEquipmentItemInput = EquipmentItemInput.extend({ id: z.uuid() });
export const SetEquipmentItemActiveInput = z.object({ id: z.uuid(), active: z.boolean() });

/** Shared equipment a session books: each item once. */
const SessionEquipmentInput = z.array(z.object({ itemId: z.uuid(), quantity: z.number().int().min(1).max(MAX_EQUIPMENT_QUANTITY) }))
  .max(MAX_SESSION_EQUIPMENT)
  .superRefine((items, ctx) => {
    const seen = new Set<string>();
    items.forEach((item, i) => {
      if (seen.has(item.itemId)) {
        ctx.addIssue({ code: 'custom', path: [i, 'itemId'], message: 'Each item once' });
      }
      seen.add(item.itemId);
    });
  });

/** A venue booked for part of a day. An end at or before the start means it ends the next day. */
const SessionInput = z.object({
  venueId: z.uuid(),
  slot: z.enum(EVENT_SLOTS),
  start: time,
  end: time,
  layout: z.enum(VENUE_LAYOUTS),
  price: money,
  equipment: SessionEquipmentInput.default([]),
});

/** A meal of the day (FR-27.2): a catering item, when it is served (local time) and the plates planned. */
const MealInput = z.object({
  menuItemId: z.uuid(),
  time,
  plates: headcount,
  note: optionalText(300),
});

const DayInput = z.object({
  date: isoDate,
  expected: headcount,
  guaranteed: headcount,
  actual: headcount.nullable(),
  sessions: z.array(SessionInput).min(1).max(MAX_DAY_SESSIONS),
  meals: z.array(MealInput).max(MAX_DAY_MEALS).default([]),
});

/**
 * A charge besides hire and meals (FR-27.2): a package priced per person per day over the days it covers,
 * an extra or another charge (a quantity and a price), each under a charge code, optionally discounted.
 */
const LineInput = z.object({
  kind: z.enum(LINE_KINDS),
  description: z.string().trim().min(2).max(120),
  chargeCodeId: z.uuid(),
  quantity: z.number().int().min(1).max(10_000),
  price: money,
  dates: z.array(isoDate).max(MAX_EVENT_DAYS),
  discount: DiscountInput.nullable(),
}).refine(line => (line.kind === 'package') === (line.dates.length > 0), { path: ['dates'], message: 'A package covers at least one day' });

/** The one event screen's fields (FR-27.1). The organiser is a company account or an organisation by name. */
export const EventFields = z.object({
  name: z.string().trim().min(2).max(120),
  type: z.enum(EVENT_TYPES),
  companyAccountId: z.uuid().nullable(),
  organiserName: z.string().trim().max(120),
  organiserPan: z.string().trim().toUpperCase().transform(value => (value === '' ? null : value)).pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{1,18}[A-Z0-9]$/).nullable()).nullable(),
  contactName: z.string().trim().min(2).max(120),
  contactPhone: optionalText(40),
  contactEmail: optionalEmail,
  notes: optionalText(2000),
  specialRequests: optionalText(2000),
  days: z.array(DayInput).min(1).max(MAX_EVENT_DAYS),
  lines: z.array(LineInput).max(MAX_EVENT_LINES).default([]),
  discount: DiscountInput.nullable().default(null),
  /** Null: the property's default, that many days before the first day. */
  freeCancelUntil: isoDate.nullable().default(null),
  /** Null: a new event takes the property's default fee; a saved one keeps its own. */
  cancelFee: amountOf(false).nullable().default(null),
})
  // Checked even while other fields are wrong, so the form names every problem at once
  .refine(value => Boolean(value.companyAccountId) || (typeof value.organiserName === 'string' && value.organiserName.trim().length >= 2), {
    path: ['organiserName'],
    message: 'Name the organiser or choose a company account',
    when: payload => typeof payload.value === 'object' && payload.value !== null,
  })
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    value.days.forEach((day, i) => {
      if (seen.has(day.date)) {
        ctx.addIssue({ code: 'custom', path: ['days', i, 'date'], message: 'Each day once' });
      }
      seen.add(day.date);
    });
    value.lines.forEach((line, i) => {
      if (line.dates.some(date => !seen.has(date))) {
        ctx.addIssue({ code: 'custom', path: ['lines', i, 'dates'], message: 'Only the event\'s days' });
      }
    });
  });
export type EventFieldsData = z.output<typeof EventFields>;

export const UpdateEventInput = z.object({ id: z.uuid(), version: z.number().int().min(1), event: EventFields });

/**
 * A status change (FR-27.1): hold as tentative until an option date (also to extend it), confirm, or end
 * an open event as cancelled or lost with a reason. Completing comes with closing (Unit 14.3).
 */
export const SetEventStatusInput = z.discriminatedUnion('status', [
  z.object({ id: z.uuid(), version: z.number().int().min(1), status: z.literal('enquiry') }),
  z.object({ id: z.uuid(), version: z.number().int().min(1), status: z.literal('tentative'), optionDate: isoDate }),
  z.object({ id: z.uuid(), version: z.number().int().min(1), status: z.literal('confirmed') }),
  z.object({
    id: z.uuid(),
    version: z.number().int().min(1),
    status: z.enum(['cancelled', 'lost']),
    reason: z.string().trim().min(2).max(500),
    /** A late cancellation's fee, waived with a reason (`event.discount`). */
    waiveFeeReason: z.string().trim().min(2).max(200).nullable().default(null),
  }),
]);
export type SetEventStatusData = z.output<typeof SetEventStatusInput>;

/**
 * Closing an event (FR-27.3): each day's actual headcount and each meal's plates served are confirmed, then
 * every charge posts to the event's account at once. Meals are named by their stored id.
 */
export const CloseEventInput = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  days: z.array(z.object({ date: isoDate, actual: headcount })).min(1).max(MAX_EVENT_DAYS),
  meals: z.array(z.object({ id: z.uuid(), served: headcount })).max(MAX_EVENT_DAYS * MAX_DAY_MEALS),
});
export type CloseEventData = z.output<typeof CloseEventInput>;

/** The property's event terms (FR-27.3). */
export const EventSettingsInput = z.object({
  discountLimit: z.string().trim().refine(v => percentBps(v) !== null && percentBps(v)! <= 10_000, 'A percentage up to 100'),
  freeCancelDays: z.number().int().min(0).max(365),
  cancelFee: amountOf(false),
});
export type EventSettingsData = z.output<typeof EventSettingsInput>;

/** Something staff should know after a save that still went through. */
export type EventWarning
  = | { kind: 'clash'; date: string; venue: string; eventNo: number; eventName: string; status: EventStatus }
    | { kind: 'capacity'; date: string; venue: string; layout: VenueLayout; seats: number; guaranteed: number }
    /** Sessions overlapping in time book more of a shared item than the property owns (Unit 15.6). */
    | { kind: 'equipment'; date: string; item: string; itemNe: string | null; owned: number; booked: number; events: { eventNo: number; eventName: string; status: EventStatus }[] };

// Unit 14.4 (FR-27.4): the kitchen's catering side, the guest list and the group block link.

export type MealStatus = 'pending' | 'preparing' | 'ready' | 'served';

/** One step on: pending → preparing → ready → served; serving records the plates served. */
export const MoveMealInput = z.discriminatedUnion('to', [
  z.object({ id: z.uuid(), to: z.literal('preparing') }),
  z.object({ id: z.uuid(), to: z.literal('ready') }),
  z.object({ id: z.uuid(), to: z.literal('served'), served: headcount }),
]);
export type MoveMealData = z.output<typeof MoveMealInput>;

export const MAX_ATTENDEES = 1_000;
/** The largest guest list file accepted: far more than 1,000 rows of names needs. */
export const MAX_ATTENDEE_FILE_BYTES = 512 * 1024;

export const AttendeeInput = z.object({
  name: z.string().trim().min(1).max(120),
  organisation: optionalText(120),
  phone: optionalText(40),
  email: z.union([z.literal(''), z.email().max(254)]).transform(value => (value === '' ? null : value)).nullable(),
});
export type AttendeeData = z.output<typeof AttendeeInput>;

/** The whole guest list, as edited: a save replaces it. */
export const SaveAttendeesInput = z.object({ eventId: z.uuid(), attendees: z.array(AttendeeInput).max(MAX_ATTENDEES) });
export type SaveAttendeesData = z.output<typeof SaveAttendeesInput>;

/** A CSV or Excel guest list, read in the action and added after the names already there. */
export const ImportAttendeesInput = z.object({
  eventId: z.uuid(),
  fileName: z.string().trim().min(1).max(255),
  format: z.enum(['csv', 'xlsx']),
  /** The file, base64. */
  data: z.base64().max(Math.ceil(MAX_ATTENDEE_FILE_BYTES / 3) * 4),
});
export type ImportAttendeesData = z.output<typeof ImportAttendeesInput>;

/** Links the group block of the event's overnight guests, or unlinks it (null). */
export const LinkGroupInput = z.object({ id: z.uuid(), groupBlockId: z.uuid().nullable() });
export type LinkGroupData = z.output<typeof LinkGroupInput>;
