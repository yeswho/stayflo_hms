import type { AmountKind, EventSlot, EventStatus, EventType, EventWarning, LineKind, VenueLayout } from './model';
import type { TenantContext } from '@/server/tenant';
import { and, asc, desc, eq, gte, inArray, lt, max, min, notInArray, sql } from 'drizzle-orm';
import { chargeCode, companyAccount, menuCategory, menuItem } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays, timeInTimeZone } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { event, eventDay, eventLine, eventMeal, eventSession, venue } from './schema';
import { accountOf, cancellationDue, estimateOf, eventCodesOf, freeCancelUntilOf } from './service/billing';
import { warningsFor } from './service/events';
import { amountText, eventTermsOf } from './service/settings';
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
/** A meal as the form edits it; `id`, `name`, `price` and `served` are what is stored (for closing). */
type EventMealValues = { id: string; menuItemId: string; name: string; price: string; time: string; plates: number; served: number | null; note: string | null };
type EventDayValues = { date: string; expected: number; guaranteed: number; actual: number | null; sessions: EventSessionValues[]; meals: EventMealValues[] };
type DiscountValues = { kind: AmountKind; value: string; reason: string };
type EventLineValues = { kind: LineKind; description: string; chargeCodeId: string; quantity: number; price: string; dates: string[]; discount: DiscountValues | null };

/** One item of the estimate (FR-27.2), money as decimal strings. */
type EstimateItem = { ref: string; kind: 'session' | 'meal' | LineKind; description: string; quantity: number; unitPrice: string; gross: string; discount: string; net: string; uncoded: boolean };
type EventBilling = {
  items: EstimateItem[];
  gross: string;
  discount: string;
  net: string;
  taxes: { name: string; rateBps: number | null; amount: string }[];
  tax: string;
  total: string;
  /** Items no charge code posts yet (no hall hire code at the property). */
  uncoded: number;
  /** The front desk limit, and whether the discounts go over it (a manager gave them). */
  discountLimitBps: number;
  overLimit: boolean;
};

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
  /** The estimate before closing, what was posted after. */
  billing: EventBilling;
  /** The event's own account: paid is payments less refunds; balance + owed, − credit. */
  account: { folioId: string | null; paid: string; balance: string };
  /** Cancelling now: free until `freeUntil` (the property's default when the event has none), else this fee before tax. */
  cancellation: { freeUntil: string | null; isDefault: boolean; feeNow: string; waivedReason: string | null };
  /** The last day; it can be closed on or after it, while confirmed. */
  lastDay: string;
  closedAt: string | null;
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
    lines: EventLineValues[];
    discount: DiscountValues | null;
    freeCancelUntil: string | null;
    cancelFee: { kind: AmountKind; value: string };
  };
};

type CateringItemView = { id: string; name: string; nameNe: string | null; category: string; price: string; isVeg: boolean };
type EventChargeCodeView = { id: string; code: string; name: string };

export type EventFormOptions = {
  venues: VenueView[];
  companies: { id: string; name: string; taxId: string | null }[];
  /** Active catering items, the only ones an event meal can use. */
  catering: CateringItemView[];
  /** What an event's other charges can post under, and the default for each kind. */
  chargeCodes: EventChargeCodeView[];
  defaultCodes: Record<LineKind, string | null>;
  /** The property's event terms, for a new event's defaults and the discount limit hint. */
  terms: { discountLimitBps: number; freeCancelDays: number; cancelFee: { kind: AmountKind; value: string } };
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
    const meals = await tx.select().from(eventMeal).where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.eventId, id))).orderBy(asc(eventMeal.serveAt), asc(eventMeal.sort));
    const lines = await tx.select().from(eventLine).where(and(eq(eventLine.orgId, ctx.orgId), eq(eventLine.eventId, id))).orderBy(asc(eventLine.sort));
    const codes = await eventCodesOf(tx, ctx);
    const terms = await eventTermsOf(tx, ctx);
    const estimate = await estimateOf(tx, ctx, row, codes);
    const account = await accountOf(tx, ctx, row.folioId);
    const open = row.status === 'enquiry' || row.status === 'tentative' || row.status === 'confirmed';
    const due = open ? await cancellationDue(tx, ctx, row, codes) : { freeUntil: await freeCancelUntilOf(tx, ctx, row, terms.freeCancelDays), feeMinor: 0n };
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    const discountValues = (kind: AmountKind | null, value: bigint | null, reason: string | null) => (kind && value !== null && reason ? { kind, value: amountText(kind, value, ctx.currency), reason } : null);
    return {
      id: row.id,
      eventNo: row.eventNo,
      version: row.version,
      status: row.status,
      optionDate: row.optionDate,
      optionExpired: expired(ctx, row.status, row.optionDate),
      statusReason: row.statusReason,
      warnings: row.status === 'cancelled' || row.status === 'lost' ? [] : await warningsFor(tx, ctx, id),
      billing: {
        items: estimate.billed.items.map(item => ({
          ref: item.ref,
          kind: item.kind,
          description: item.description,
          quantity: item.quantity,
          unitPrice: money(item.unitPriceMinor),
          gross: money(item.grossMinor),
          discount: money(item.lineDiscountMinor + item.eventDiscountMinor),
          net: money(item.netMinor),
          uncoded: !item.chargeCodeId && item.grossMinor > 0n,
        })),
        gross: money(estimate.billed.grossMinor),
        discount: money(estimate.billed.discountMinor),
        net: money(estimate.billed.netMinor),
        taxes: estimate.taxes.map(t => ({ name: t.name, rateBps: t.rateBps, amount: money(t.amountMinor) })),
        tax: money(estimate.taxMinor),
        total: money(estimate.totalMinor),
        uncoded: estimate.uncoded,
        discountLimitBps: terms.discountLimitBps,
        overLimit: estimate.billed.discountMinor * 10_000n > estimate.billed.grossMinor * BigInt(terms.discountLimitBps),
      },
      account: { folioId: row.folioId, paid: money(account.paidMinor), balance: money(account.balanceMinor) },
      cancellation: { freeUntil: due.freeUntil, isDefault: row.freeCancelUntil === null, feeNow: money(due.feeMinor), waivedReason: row.cancelFeeWaivedReason },
      lastDay: days.at(-1)?.date ?? '',
      closedAt: row.closedAt?.toISOString() ?? null,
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
          meals: meals.filter(m => m.eventDayId === d.id).map(m => ({
            id: m.id,
            menuItemId: m.menuItemId,
            name: m.name,
            price: money(m.unitPriceMinor),
            time: timeInTimeZone(m.serveAt, ctx.timezone),
            plates: m.plannedPlates,
            served: m.servedPlates,
            note: m.note,
          })),
        })),
        lines: lines.map(l => ({
          kind: l.kind,
          description: l.description,
          chargeCodeId: l.chargeCodeId,
          quantity: l.quantity,
          price: money(l.unitPriceMinor),
          dates: l.dates,
          discount: discountValues(l.discountKind, l.discountValue, l.discountReason),
        })),
        discount: discountValues(row.discountKind, row.discountValue, row.discountReason),
        freeCancelUntil: row.freeCancelUntil,
        cancelFee: { kind: row.cancelFeeKind, value: amountText(row.cancelFeeKind, row.cancelFeeValue, ctx.currency) },
      },
    };
  });
}

/** The property's event terms as the settings form edits them. */
export function getEventTerms(ctx: TenantContext): Promise<EventFormOptions['terms']> {
  return withTenant(ctx, async (tx) => {
    const terms = await eventTermsOf(tx, ctx);
    const fee = terms.cancelFee;
    return { discountLimitBps: terms.discountLimitBps, freeCancelDays: terms.freeCancelDays, cancelFee: { kind: fee.kind, value: fee.kind === 'percent' ? amountText('percent', BigInt(fee.bps), ctx.currency) : amountText('amount', fee.minor, ctx.currency) } };
  });
}

/**
 * What the event screen chooses from: the venues, the active company accounts (no OTAs), the active
 * catering items, the charge codes other charges can use and the property's event terms.
 */
export async function getEventFormOptions(ctx: TenantContext): Promise<EventFormOptions> {
  const venues = await getVenues(ctx);
  const terms = await getEventTerms(ctx);
  return withTenant(ctx, async (tx) => {
    const companies = await tx
      .select({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId })
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.isActive, true), notInArray(companyAccount.kind, ['ota'])))
      .orderBy(asc(companyAccount.name));
    const catering = await tx
      .select({ id: menuItem.id, name: menuItem.name, nameNe: menuItem.nameNe, category: menuCategory.name, priceMinor: menuItem.priceMinor, isVeg: menuItem.isVeg })
      .from(menuItem)
      .innerJoin(menuCategory, and(eq(menuCategory.orgId, menuItem.orgId), eq(menuCategory.id, menuItem.categoryId)))
      .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId), eq(menuItem.isActive, true), eq(menuCategory.isActive, true), eq(menuCategory.kind, 'catering')))
      .orderBy(asc(menuCategory.sort), asc(menuItem.sort), asc(menuItem.name));
    const chargeCodes = await tx
      .select({ id: chargeCode.id, code: chargeCode.code, name: chargeCode.name, systemKey: chargeCode.systemKey })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.isActive, true), inArray(chargeCode.category, ['misc', 'fnb'])))
      .orderBy(asc(chargeCode.code));
    const usable = chargeCodes.filter(c => c.systemKey !== 'cancellation_fee' && c.systemKey !== 'event_cancellation_fee');
    const keyed = (key: string) => usable.find(c => c.systemKey === key)?.id ?? null;
    return {
      venues,
      companies,
      catering: catering.map(({ priceMinor, ...item }) => ({ ...item, price: toDecimalString(priceMinor, ctx.currency) })),
      chargeCodes: usable.map(({ systemKey: _key, ...code }) => code),
      defaultCodes: { package: keyed('event_package'), extra: keyed('event_extra'), other: keyed('event_extra') },
      terms,
    };
  });
}
