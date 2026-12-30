import type { EventSlot, EventStatus, EventType, EventWarning, VenueLayout } from './model';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gte, inArray, lt, max, min, notInArray, sql } from 'drizzle-orm';
import { companyAccount } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays, timeInTimeZone } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { event, eventDay, eventSession, venue } from './schema';
import { warningsFor } from './service/events';
import 'server-only';

// Event and venue reads (Unit 14.2, FR-27.1). Times leave as the property's wall-clock `HH:MM`, money as
// decimal strings in the property's currency.

export type VenueView = {
  id: string;
  name: string;
  nameNe: string | null;
  capacities: Partial<Record<VenueLayout, number>>;
  halfDay: string | null;
  fullDay: string | null;
  evening: string | null;
  isActive: boolean;
  sort: number;
};

export type CalendarBlock = {
  sessionId: string;
  eventId: string;
  eventNo: number;
  name: string;
  type: EventType;
  status: EventStatus;
  optionExpired: boolean;
  venueId: string;
  /** The event day the session belongs to. */
  date: string;
  start: string;
  end: string;
  /** The session runs past midnight into the next day. */
  overnight: boolean;
};

export type VenueCalendar = {
  start: string;
  days: number;
  venues: { id: string; name: string; isActive: boolean }[];
  blocks: CalendarBlock[];
};

export type EventListRow = {
  id: string;
  eventNo: number;
  name: string;
  type: EventType;
  status: EventStatus;
  optionDate: string | null;
  optionExpired: boolean;
  organiserName: string;
  firstDay: string;
  lastDay: string;
  guaranteed: number;
  venues: string[];
};

type EventSessionValues = { venueId: string; slot: EventSlot; start: string; end: string; layout: VenueLayout; price: string };
type EventDayValues = { date: string; expected: number; guaranteed: number; actual: number | null; sessions: EventSessionValues[] };

export type EventDetail = {
  id: string;
  eventNo: number;
  version: number;
  status: EventStatus;
  optionDate: string | null;
  optionExpired: boolean;
  statusReason: string | null;
  /** Overlaps with other events still on and over-capacity days, as of now. */
  warnings: EventWarning[];
  fields: {
    name: string;
    type: EventType;
    companyAccountId: string | null;
    organiserName: string;
    organiserPan: string | null;
    contactName: string;
    contactPhone: string | null;
    contactEmail: string | null;
    notes: string | null;
    specialRequests: string | null;
    days: EventDayValues[];
  };
};

export type EventFormOptions = {
  venues: VenueView[];
  companies: { id: string; name: string; taxId: string | null }[];
};

const expired = (ctx: TenantContext, status: EventStatus, optionDate: string | null) => status === 'tentative' && optionDate !== null && optionDate < ctx.businessDate;
const price = (ctx: TenantContext, minor: bigint | null) => (minor === null ? null : toDecimalString(minor, ctx.currency));

/** The property's venues, active first, in their order. */
export function getVenues(ctx: TenantContext): Promise<VenueView[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(venue)
      .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId)))
      .orderBy(desc(venue.isActive), asc(venue.sort), asc(venue.name));
    return rows.map(v => ({
      id: v.id,
      name: v.name,
      nameNe: v.nameNe,
      capacities: v.capacities,
      halfDay: price(ctx, v.halfDayMinor),
      fullDay: price(ctx, v.fullDayMinor),
      evening: price(ctx, v.eveningMinor),
      isActive: v.isActive,
      sort: v.sort,
    }));
  });
}

/**
 * The venue calendar (FR-27.1): sessions of events still on whose day falls in `[start, start + days)`,
 * on the active venues and any inactive one still booked in the window.
 */
export function getVenueCalendar(ctx: TenantContext, start: string, days: number): Promise<VenueCalendar> {
  return withTenant(ctx, async (tx) => {
    const end = addDays(start, days);
    const rows = await tx
      .select({
        sessionId: eventSession.id,
        eventId: event.id,
        eventNo: event.eventNo,
        name: event.name,
        type: event.type,
        status: event.status,
        optionDate: event.optionDate,
        venueId: eventSession.venueId,
        date: eventDay.date,
        startsAt: eventSession.startsAt,
        endsAt: eventSession.endsAt,
      })
      .from(eventSession)
      .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
      .innerJoin(event, eq(event.id, eventSession.eventId))
      .where(and(
        eq(eventSession.orgId, ctx.orgId),
        eq(eventSession.propertyId, ctx.propertyId),
        gte(eventDay.date, start),
        lt(eventDay.date, end),
        notInArray(event.status, ['cancelled', 'lost']),
      ))
      .orderBy(asc(eventSession.startsAt));
    const booked = new Set(rows.map(r => r.venueId));
    const venues = (await tx
      .select({ id: venue.id, name: venue.name, isActive: venue.isActive })
      .from(venue)
      .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId)))
      .orderBy(asc(venue.sort), asc(venue.name)))
      .filter(v => v.isActive || booked.has(v.id));
    return {
      start,
      days,
      venues,
      blocks: rows.map((r) => {
        const until = timeInTimeZone(r.endsAt, ctx.timezone);
        return {
          sessionId: r.sessionId,
          eventId: r.eventId,
          eventNo: r.eventNo,
          name: r.name,
          type: r.type,
          status: r.status,
          optionExpired: expired(ctx, r.status, r.optionDate),
          venueId: r.venueId,
          date: r.date,
          start: timeInTimeZone(r.startsAt, ctx.timezone),
          end: until,
          overnight: r.endsAt.getTime() - r.startsAt.getTime() >= 86_400_000 || until <= timeInTimeZone(r.startsAt, ctx.timezone),
        };
      }),
    };
  });
}

/**
 * Events by when they run (upcoming: last day on or after the business date; past: before it), newest
 * relevant first, filtered by status (or "option expired") and type. At most 200.
 */
export function getEvents(ctx: TenantContext, filter: { period: 'upcoming' | 'past'; status?: EventStatus | 'option_expired'; type?: EventType }): Promise<EventListRow[]> {
  return withTenant(ctx, async (tx) => {
    const firstDay = min(eventDay.date);
    const lastDay = max(eventDay.date);
    const status = filter.status === 'option_expired'
      ? and(eq(event.status, 'tentative'), lt(event.optionDate, ctx.businessDate))
      : filter.status ? eq(event.status, filter.status) : undefined;
    const rows = await tx
      .select({
        id: event.id,
        eventNo: event.eventNo,
        name: event.name,
        type: event.type,
        status: event.status,
        optionDate: event.optionDate,
        organiserName: event.organiserName,
        firstDay,
        lastDay,
        guaranteed: max(eventDay.guaranteed),
      })
      .from(event)
      .innerJoin(eventDay, eq(eventDay.eventId, event.id))
      .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), status, filter.type ? eq(event.type, filter.type) : undefined))
      .groupBy(event.id)
      .having(filter.period === 'upcoming' ? sql`${lastDay} >= ${ctx.businessDate}` : sql`${lastDay} < ${ctx.businessDate}`)
      .orderBy(filter.period === 'upcoming' ? asc(firstDay) : desc(lastDay), asc(event.eventNo))
      .limit(200);
    const ids = rows.map(r => r.id);
    const places = ids.length === 0
      ? []
      : await tx
          .selectDistinct({ eventId: eventSession.eventId, name: venue.name })
          .from(eventSession)
          .innerJoin(venue, eq(venue.id, eventSession.venueId))
          .where(and(eq(eventSession.orgId, ctx.orgId), inArray(eventSession.eventId, ids)))
          .orderBy(asc(venue.name));
    return rows.map(r => ({
      ...r,
      firstDay: r.firstDay!,
      lastDay: r.lastDay!,
      guaranteed: r.guaranteed ?? 0,
      optionExpired: expired(ctx, r.status, r.optionDate),
      venues: places.filter(p => p.eventId === r.id).map(p => p.name),
    }));
  });
}

/** One event as the event screen edits it, or null when it isn't at this property. */
export function getEvent(ctx: TenantContext, id: string): Promise<EventDetail | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select().from(event).where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.id, id)));
    if (!row) {
      return null;
    }
    const days = await tx.select().from(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), eq(eventDay.eventId, id))).orderBy(asc(eventDay.date));
    const sessions = await tx.select().from(eventSession).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, id))).orderBy(asc(eventSession.startsAt), asc(eventSession.sort));
    return {
      id: row.id,
      eventNo: row.eventNo,
      version: row.version,
      status: row.status,
      optionDate: row.optionDate,
      optionExpired: expired(ctx, row.status, row.optionDate),
      statusReason: row.statusReason,
      warnings: row.status === 'cancelled' || row.status === 'lost' ? [] : await warningsFor(tx, ctx, id),
      fields: {
        name: row.name,
        type: row.type,
        companyAccountId: row.companyAccountId,
        organiserName: row.organiserName,
        organiserPan: row.organiserPan,
        contactName: row.contactName,
        contactPhone: row.contactPhone,
        contactEmail: row.contactEmail,
        notes: row.notes,
        specialRequests: row.specialRequests,
        days: days.map(d => ({
          date: d.date,
          expected: d.expected,
          guaranteed: d.guaranteed,
          actual: d.actual,
          sessions: sessions.filter(s => s.eventDayId === d.id).map(s => ({
            venueId: s.venueId,
            slot: s.slot,
            start: timeInTimeZone(s.startsAt, ctx.timezone),
            end: timeInTimeZone(s.endsAt, ctx.timezone),
            layout: s.layout,
            price: toDecimalString(s.priceMinor, ctx.currency),
          })),
        })),
      },
    };
  });
}

/** What the event screen chooses from: the venues and the active company accounts (no OTAs). */
export async function getEventFormOptions(ctx: TenantContext): Promise<EventFormOptions> {
  const venues = await getVenues(ctx);
  const companies = await withTenant(ctx, tx => tx
    .select({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId })
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.isActive, true), notInArray(companyAccount.kind, ['ota'])))
    .orderBy(asc(companyAccount.name)));
  return { venues, companies };
}
