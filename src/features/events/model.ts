import * as z from 'zod';

// Inputs of the events feature (Unit 14.2, PRD FR-27.1). Shared by the actions (server) and the forms
// (client), so no server imports here.

export const VENUE_LAYOUTS = ['theatre', 'classroom', 'u_shape', 'boardroom', 'banquet', 'cocktail'] as const;
export type VenueLayout = (typeof VENUE_LAYOUTS)[number];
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

const money = z.string().trim().regex(/^\d{1,9}(?:\.\d{1,3})?$/);
const optionalMoney = z.string().trim().transform(v => (v === '' ? null : v)).pipe(money.nullable()).nullable();
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value)).nullable();
const optionalEmail = z.union([z.literal(''), z.email().max(254)]).transform(value => (value === '' ? null : value.toLowerCase())).nullable();
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const isoDate = z.iso.date();
const headcount = z.number().int().min(0).max(10_000);

const capacities = z.partialRecord(z.enum(VENUE_LAYOUTS), z.number().int().min(1).max(10_000));

/** A venue as staff set it up: a layout left out isn't offered; prices are before tax and may be left blank. */
export const VenueInput = z.object({
  name: z.string().trim().min(2).max(60),
  nameNe: optionalText(60),
  capacities: capacities.refine(c => Object.keys(c).length > 0, 'At least one layout'),
  halfDay: optionalMoney,
  fullDay: optionalMoney,
  evening: optionalMoney,
  sort: z.number().int().min(0).max(999),
});
export type VenueData = z.output<typeof VenueInput>;

export const UpdateVenueInput = VenueInput.extend({ id: z.uuid() });
export const SetVenueActiveInput = z.object({ id: z.uuid(), active: z.boolean() });

/** A venue booked for part of a day. An end at or before the start means it ends the next day. */
const SessionInput = z.object({
  venueId: z.uuid(),
  slot: z.enum(EVENT_SLOTS),
  start: time,
  end: time,
  layout: z.enum(VENUE_LAYOUTS),
  price: money,
});

const DayInput = z.object({
  date: isoDate,
  expected: headcount,
  guaranteed: headcount,
  actual: headcount.nullable(),
  sessions: z.array(SessionInput).min(1).max(MAX_DAY_SESSIONS),
});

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
  z.object({ id: z.uuid(), version: z.number().int().min(1), status: z.enum(['cancelled', 'lost']), reason: z.string().trim().min(2).max(500) }),
]);
export type SetEventStatusData = z.output<typeof SetEventStatusInput>;

/** Something staff should know after a save that still went through. */
export type EventWarning
  = | { kind: 'clash'; date: string; venue: string; eventNo: number; eventName: string; status: EventStatus }
    | { kind: 'capacity'; date: string; venue: string; layout: VenueLayout; seats: number; guaranteed: number };
