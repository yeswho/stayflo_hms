import type { AmountKind, EquipmentPreset, EventSlot, EventStatus, EventType, EventWarning, LineKind, MealStatus, VenueCategory, VenueLayout } from './model';
import type { PrintBranding } from '@/features/tenancy';
import type { TenantContext } from '@/server/tenant';
import type { TaxIdKind } from '@/utils/markets';
import type { ChargeTax } from '@/utils/tax';
import { and, asc, desc, eq, gte, inArray, isNull, lt, max, min, ne, notInArray, or, sql } from 'drizzle-orm';
import { chargeTaxesIn } from '@/features/accounting';
import { loadPrintBranding } from '@/features/tenancy';
import { billCancellation, chargeCode, companyAccount, expense, expenseCategory, expenseReversal, groupBlock, maintenanceTicket, menuCategory, menuItem, property, purchaseBill, purchaseBillLine, vendor } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { addDays, timeInTimeZone } from '@/utils/BusinessDate';
import { marketOf, MARKETS } from '@/utils/markets';
import { toDecimalString } from '@/utils/money';
import { equipmentItem, event, eventAttendee, eventDay, eventLine, eventMeal, eventSession, eventSessionEquipment, venue, venueEquipment } from './schema';
import { accountOf, cancellationDue, estimateOf, eventCodesOf, freeCancelUntilOf } from './service/billing';
import { warningsFor } from './service/events';
import { amountText, eventTermsOf } from './service/settings';
import 'server-only';

// Event and venue reads (Unit 14.2, FR-27.1). Times leave as the property's wall-clock `HH:MM`, money as
// decimal strings in the property's currency.

export type VenueView = {
  id: string;
  category: VenueCategory;
  name: string;
  nameNe: string | null;
  capacities: Partial<Record<VenueLayout, number>>;
  halfDay: string | null;
  fullDay: string | null;
  evening: string | null;
  isActive: boolean;
  sort: number;
};

/** An item of a venue's equipment: a suggested one (named on screen) or one typed in. */
export type EquipmentView = { id: string; preset: EquipmentPreset | null; name: string | null; quantity: number };

/** A maintenance ticket on a venue that isn't fixed yet (open or in progress). */
type VenueFault = { id: string; title: string; status: 'open' | 'in_progress'; priority: 'urgent' | 'high' | 'normal' | 'low'; equipmentId: string | null; asset: string | null; createdAt: string };

export type VenueSetupView = VenueView & { equipment: EquipmentView[]; faults: VenueFault[] };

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

type EventSessionValues = { venueId: string; slot: EventSlot; start: string; end: string; layout: VenueLayout; price: string; equipment: { itemId: string; quantity: number }[] };
/** A meal as the form edits it; `id`, `name`, `price`, `served` and the kitchen's `status` are what is stored. */
type EventMealValues = { id: string; menuItemId: string; name: string; price: string; time: string; plates: number; served: number | null; note: string | null; status: MealStatus };
type EventDayValues = { date: string; expected: number; guaranteed: number; actual: number | null; sessions: EventSessionValues[]; meals: EventMealValues[] };
type DiscountValues = { kind: AmountKind; value: string; reason: string };
type EventLineValues = { kind: LineKind; description: string; chargeCodeId: string; quantity: number; price: string; dates: string[]; discount: DiscountValues | null };

/** One item of the estimate (FR-27.2), money as decimal strings. */
type EstimateItem = { ref: string; kind: 'session' | 'meal' | LineKind; description: string; date: string | null; quantity: number; unitPrice: string; gross: string; discount: string; net: string; uncoded: boolean };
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
  /** The guest list (Unit 14.4), in its order. */
  attendees: AttendeeView[];
  /** The group block of the overnight guests (Unit 14.4). */
  group: { id: string; name: string; arrival: string; departure: string; status: 'open' | 'released' } | null;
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

type CateringItemView = { id: string; name: string; nameNe: string | null; category: string; price: string; isVeg: boolean; chargeCodeId: string };
type EventChargeCodeView = { id: string; code: string; name: string };

export type AttendeeView = { name: string; organisation: string | null; phone: string | null; email: string | null };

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
  /** The hall hire charge code venue sessions post to; null when the property has none active. */
  hallCode: string | null;
  /** The taxes of every charge code above, by id, for the form's live total with service charge and VAT. */
  taxes: Record<string, ChargeTax[]>;
  /** Shared equipment (Unit 15.6): active items, and switched-off ones the event already books. */
  equipment: EquipmentItemView[];
  /** Other events' bookings of shared equipment from the day before the business date on, to show what is free. */
  bookings: EquipmentBookingView[];
  /** The property's time zone, to place the form's sessions in time as the service does. */
  timezone: string;
};

export type EquipmentItemView = { id: string; name: string; nameNe: string | null; quantity: number; isActive: boolean };
export type EquipmentBookingView = { itemId: string; startsAt: string; endsAt: string; quantity: number; held: boolean; eventNo: number; eventName: string };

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
      category: v.category,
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

/** Settings → Venues: each venue with its equipment and the faults reported on it that aren't fixed yet. */
export async function getVenueSetup(ctx: TenantContext): Promise<VenueSetupView[]> {
  const venues = await getVenues(ctx);
  return withTenant(ctx, async (tx) => {
    const scope = (table: typeof venueEquipment | typeof maintenanceTicket) => and(eq(table.orgId, ctx.orgId), eq(table.propertyId, ctx.propertyId));
    const items = await tx
      .select({ id: venueEquipment.id, venueId: venueEquipment.venueId, preset: venueEquipment.preset, name: venueEquipment.name, quantity: venueEquipment.quantity })
      .from(venueEquipment)
      .where(scope(venueEquipment))
      .orderBy(asc(venueEquipment.sort));
    const faults = await tx
      .select({ id: maintenanceTicket.id, venueId: maintenanceTicket.venueId, title: maintenanceTicket.title, status: maintenanceTicket.status, priority: maintenanceTicket.priority, equipmentId: maintenanceTicket.venueEquipmentId, asset: maintenanceTicket.asset, createdAt: maintenanceTicket.createdAt })
      .from(maintenanceTicket)
      .where(and(scope(maintenanceTicket), inArray(maintenanceTicket.status, ['open', 'in_progress']), sql`${maintenanceTicket.venueId} is not null`))
      .orderBy(asc(maintenanceTicket.createdAt));
    return venues.map(v => ({
      ...v,
      equipment: items.filter(item => item.venueId === v.id).map(({ venueId: _, ...item }) => ({ ...item, preset: item.preset as EquipmentPreset | null })),
      faults: faults.filter(f => f.venueId === v.id).map(({ venueId: _, ...f }) => ({ ...f, status: f.status as VenueFault['status'], createdAt: f.createdAt.toISOString() })),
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
    const booked = sessions.length === 0
      ? []
      : await tx
          .select({ sessionId: eventSessionEquipment.sessionId, itemId: eventSessionEquipment.itemId, quantity: eventSessionEquipment.quantity })
          .from(eventSessionEquipment)
          .innerJoin(equipmentItem, eq(equipmentItem.id, eventSessionEquipment.itemId))
          .where(and(eq(eventSessionEquipment.orgId, ctx.orgId), inArray(eventSessionEquipment.sessionId, sessions.map(x => x.id))))
          .orderBy(asc(equipmentItem.sort), asc(equipmentItem.name));
    const meals = await tx.select().from(eventMeal).where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.eventId, id))).orderBy(asc(eventMeal.serveAt), asc(eventMeal.sort));
    const lines = await tx.select().from(eventLine).where(and(eq(eventLine.orgId, ctx.orgId), eq(eventLine.eventId, id))).orderBy(asc(eventLine.sort));
    const attendees = await tx
      .select({ name: eventAttendee.name, organisation: eventAttendee.organisation, phone: eventAttendee.phone, email: eventAttendee.email })
      .from(eventAttendee)
      .where(and(eq(eventAttendee.orgId, ctx.orgId), eq(eventAttendee.eventId, id)))
      .orderBy(asc(eventAttendee.sort));
    const [group] = row.groupBlockId
      ? await tx
          .select({ id: groupBlock.id, name: groupBlock.name, arrival: groupBlock.arrival, departure: groupBlock.departure, status: groupBlock.status })
          .from(groupBlock)
          .where(and(eq(groupBlock.orgId, ctx.orgId), eq(groupBlock.id, row.groupBlockId)))
      : [];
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
          date: item.date,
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
      attendees,
      group: group ?? null,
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
            equipment: booked.filter(b => b.sessionId === s.id).map(b => ({ itemId: b.itemId, quantity: b.quantity })),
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
            status: m.status,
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
export async function getEventFormOptions(ctx: TenantContext, eventId: string | null = null): Promise<EventFormOptions> {
  const venues = await getVenues(ctx);
  const terms = await getEventTerms(ctx);
  return withTenant(ctx, async (tx) => {
    const companies = await tx
      .select({ id: companyAccount.id, name: companyAccount.name, taxId: companyAccount.taxId })
      .from(companyAccount)
      .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.isActive, true), notInArray(companyAccount.kind, ['ota'])))
      .orderBy(asc(companyAccount.name));
    const catering = await tx
      .select({ id: menuItem.id, name: menuItem.name, nameNe: menuItem.nameNe, category: menuCategory.name, priceMinor: menuItem.priceMinor, isVeg: menuItem.isVeg, chargeCodeId: menuItem.chargeCodeId })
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
    const { hall } = await eventCodesOf(tx, ctx);
    const taxes: Record<string, ChargeTax[]> = {};
    for (const id of new Set([...usable.map(c => c.id), ...catering.map(c => c.chargeCodeId), ...(hall ? [hall] : [])])) {
      taxes[id] = await chargeTaxesIn(tx, ctx, { id });
    }
    const own = eventId
      ? (await tx
          .selectDistinct({ itemId: eventSessionEquipment.itemId })
          .from(eventSessionEquipment)
          .innerJoin(eventSession, eq(eventSession.id, eventSessionEquipment.sessionId))
          .where(and(eq(eventSessionEquipment.orgId, ctx.orgId), eq(eventSession.eventId, eventId)))).map(r => r.itemId)
      : [];
    const equipment = await tx
      .select({ id: equipmentItem.id, name: equipmentItem.name, nameNe: equipmentItem.nameNe, quantity: equipmentItem.quantity, isActive: equipmentItem.isActive })
      .from(equipmentItem)
      .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId), own.length > 0 ? or(eq(equipmentItem.isActive, true), inArray(equipmentItem.id, own)) : eq(equipmentItem.isActive, true)))
      .orderBy(asc(equipmentItem.sort), asc(equipmentItem.name));
    const bookings = equipment.length === 0
      ? []
      : await tx
          .select({ itemId: eventSessionEquipment.itemId, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, quantity: eventSessionEquipment.quantity, held: eventSession.blocksVenue, eventNo: event.eventNo, eventName: event.name })
          .from(eventSessionEquipment)
          .innerJoin(eventSession, eq(eventSession.id, eventSessionEquipment.sessionId))
          .innerJoin(event, eq(event.id, eventSession.eventId))
          .where(and(
            eq(eventSessionEquipment.orgId, ctx.orgId),
            eq(eventSessionEquipment.propertyId, ctx.propertyId),
            eventId ? ne(eventSession.eventId, eventId) : undefined,
            notInArray(event.status, ['cancelled', 'lost', 'completed']),
            sql`${eventSession.endsAt} > (${addDays(ctx.businessDate, -1)}::date)::timestamptz`,
          ))
          .orderBy(asc(eventSession.startsAt));
    return {
      equipment,
      bookings: bookings.map(b => ({ ...b, startsAt: b.startsAt.toISOString(), endsAt: b.endsAt.toISOString() })),
      timezone: ctx.timezone,
      venues,
      companies,
      catering: catering.map(({ priceMinor, ...item }) => ({ ...item, price: toDecimalString(priceMinor, ctx.currency) })),
      chargeCodes: usable.map(({ systemKey: _key, ...code }) => code),
      defaultCodes: { package: keyed('event_package'), extra: keyed('event_extra'), other: keyed('event_extra') },
      terms,
      hallCode: hall,
      taxes,
    };
  });
}

/** The hotel as a quotation prints it: name, address and tax registration. */
type QuotationSeller = { name: string; address: string | null; taxId: string | null; taxIdKind: TaxIdKind };

/**
 * What the event's quotation prints (FR-27.2): the event with its estimate as saved, the hotel issuing it,
 * the group's branding and the business date it is issued on. Not a tax invoice: the bill is invoiced from
 * the event's account after closing.
 */
export async function getEventQuotation(ctx: TenantContext, id: string): Promise<{ event: EventDetail; seller: QuotationSeller; branding: PrintBranding; issued: string } | null> {
  const ev = await getEvent(ctx, id);
  if (!ev) {
    return null;
  }
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select({ name: property.name, taxId: property.taxId, address: property.address, country: property.country }).from(property).where(eq(property.id, ctx.propertyId));
    const address = row?.address ? [row.address.line1, row.address.line2, row.address.city, row.address.district].filter(Boolean).join(', ') : '';
    return {
      event: ev,
      seller: { name: row?.name ?? ctx.propertyName, address: address || null, taxId: row?.taxId ?? null, taxIdKind: MARKETS[marketOf(row?.country ?? ctx.country)].taxId },
      branding: await loadPrintBranding(tx, ctx.orgId),
      issued: ctx.businessDate,
    };
  });
}

// Unit 14.4 (FR-27.4): the kitchen's catering side, the group block link and the paperwork.

/** A meal on the kitchen's catering side, labelled with its event. */
export type CateringTicket = {
  id: string;
  eventNo: number;
  eventName: string;
  venue: string | null;
  /** Wall clock, `HH:MM`, and the instant, for how late it is. */
  time: string;
  serveAt: string;
  name: string;
  plates: number;
  served: number | null;
  note: string | null;
  status: MealStatus;
};

/** The business date's meals of confirmed events, by serving time, with each one's venue at that time. */
export function getCateringBoard(ctx: TenantContext): Promise<{ date: string; tickets: CateringTicket[] }> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: eventMeal.id,
        dayId: eventMeal.eventDayId,
        eventNo: event.eventNo,
        eventName: event.name,
        serveAt: eventMeal.serveAt,
        name: eventMeal.name,
        plates: eventMeal.plannedPlates,
        served: eventMeal.servedPlates,
        note: eventMeal.note,
        status: eventMeal.status,
      })
      .from(eventMeal)
      .innerJoin(eventDay, and(eq(eventDay.orgId, eventMeal.orgId), eq(eventDay.id, eventMeal.eventDayId)))
      .innerJoin(event, and(eq(event.orgId, eventMeal.orgId), eq(event.id, eventMeal.eventId)))
      .where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.propertyId, ctx.propertyId), eq(eventDay.date, ctx.businessDate), eq(event.status, 'confirmed')))
      .orderBy(asc(eventMeal.serveAt), asc(event.eventNo), asc(eventMeal.sort));
    const dayIds = [...new Set(rows.map(r => r.dayId))];
    const sessions = dayIds.length === 0
      ? []
      : await tx
          .select({ dayId: eventSession.eventDayId, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, venue: venue.name })
          .from(eventSession)
          .innerJoin(venue, and(eq(venue.orgId, eventSession.orgId), eq(venue.id, eventSession.venueId)))
          .where(and(eq(eventSession.orgId, ctx.orgId), inArray(eventSession.eventDayId, dayIds)))
          .orderBy(asc(eventSession.startsAt));
    // The venue the meal is served in: the session running at the time, else the day's first
    const venueAt = (dayId: string, at: Date) => {
      const ofDay = sessions.filter(s => s.dayId === dayId);
      return (ofDay.find(s => s.startsAt <= at && at < s.endsAt) ?? ofDay[0])?.venue ?? null;
    };
    return {
      date: ctx.businessDate,
      tickets: rows.map(r => ({
        id: r.id,
        eventNo: r.eventNo,
        eventName: r.eventName,
        venue: venueAt(r.dayId, r.serveAt),
        time: timeInTimeZone(r.serveAt, ctx.timezone),
        serveAt: r.serveAt.toISOString(),
        name: r.name,
        plates: r.plates,
        served: r.served,
        note: r.note,
        status: r.status,
      })),
    };
  });
}

export type GroupChoice = { id: string; name: string; arrival: string; departure: string };

/** Open group blocks no other event is linked to, the nearest to the event's dates first. */
export function getLinkableGroups(ctx: TenantContext, eventId: string): Promise<GroupChoice[]> {
  return withTenant(ctx, tx => tx
    .select({ id: groupBlock.id, name: groupBlock.name, arrival: groupBlock.arrival, departure: groupBlock.departure })
    .from(groupBlock)
    .leftJoin(event, and(eq(event.orgId, groupBlock.orgId), eq(event.groupBlockId, groupBlock.id)))
    .where(and(eq(groupBlock.orgId, ctx.orgId), eq(groupBlock.propertyId, ctx.propertyId), eq(groupBlock.status, 'open'), gte(groupBlock.departure, ctx.businessDate), or(isNull(event.id), eq(event.id, eventId))))
    .orderBy(asc(groupBlock.arrival), asc(groupBlock.name))
    .limit(100));
}

/** The event a group block is linked to, for the block's page. */
export function getEventOfGroup(ctx: TenantContext, groupBlockId: string): Promise<{ id: string; eventNo: number; name: string; status: EventStatus } | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ id: event.id, eventNo: event.eventNo, name: event.name, status: event.status })
      .from(event)
      .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.groupBlockId, groupBlockId)));
    return row ?? null;
  });
}

/**
 * What a new group block starts from when it is started from an event: its name, nights from the first
 * day to the morning after the last, and its contact. Null when the event can't take a block (over, or
 * linked to one already).
 */
export function getGroupPrefill(ctx: TenantContext, eventId: string): Promise<{ eventId: string; eventNo: number; name: string; arrival: string; departure: string; contactName: string; contactEmail: string | null; contactPhone: string | null } | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ id: event.id, eventNo: event.eventNo, name: event.name, status: event.status, groupBlockId: event.groupBlockId, contactName: event.contactName, contactEmail: event.contactEmail, contactPhone: event.contactPhone, first: min(eventDay.date), last: max(eventDay.date) })
      .from(event)
      .innerJoin(eventDay, and(eq(eventDay.orgId, event.orgId), eq(eventDay.eventId, event.id)))
      .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.id, eventId), ne(event.status, 'cancelled'), ne(event.status, 'lost'), ne(event.status, 'completed')))
      .groupBy(event.id);
    if (!row || row.groupBlockId || !row.first || !row.last) {
      return null;
    }
    return { eventId: row.id, eventNo: row.eventNo, name: row.name, arrival: row.first, departure: addDays(row.last, 1), contactName: row.contactName, contactEmail: row.contactEmail, contactPhone: row.contactPhone };
  });
}

/** Settings → Venues → Shared equipment (Unit 15.6): every item, active first, with how many upcoming sessions book it. */
export function getEquipmentItems(ctx: TenantContext): Promise<(EquipmentItemView & { upcoming: number })[]> {
  return withTenant(ctx, async (tx) => {
    const upcoming = tx
      .select({ itemId: eventSessionEquipment.itemId, count: sql<number>`count(*)::int`.as('count') })
      .from(eventSessionEquipment)
      .innerJoin(eventSession, eq(eventSession.id, eventSessionEquipment.sessionId))
      .innerJoin(event, eq(event.id, eventSession.eventId))
      .where(and(eq(eventSessionEquipment.orgId, ctx.orgId), notInArray(event.status, ['cancelled', 'lost', 'completed']), sql`${eventSession.endsAt} >= (${ctx.businessDate}::date)::timestamptz`))
      .groupBy(eventSessionEquipment.itemId)
      .as('upcoming');
    const rows = await tx
      .select({ id: equipmentItem.id, name: equipmentItem.name, nameNe: equipmentItem.nameNe, quantity: equipmentItem.quantity, isActive: equipmentItem.isActive, upcoming: sql<number>`coalesce(${upcoming.count}, 0)`.mapWith(Number) })
      .from(equipmentItem)
      .leftJoin(upcoming, eq(upcoming.itemId, equipmentItem.id))
      .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId)))
      .orderBy(desc(equipmentItem.isActive), asc(equipmentItem.sort), asc(equipmentItem.name));
    return rows;
  });
}

type EventCostRow = { source: 'expense' | 'bill'; id: string; date: string; description: string; payee: string | null; amount: string };
export type EventCostsView = {
  items: EventCostRow[];
  total: string;
  /** Charges before tax: posted once closed or cancelled with a fee, else the estimate. */
  revenue: string;
  estimated: boolean;
  margin: string;
  /** Margin over revenue in basis points; null without revenue. */
  marginBps: number | null;
};

/**
 * What an event cost (Unit 15.6, FR-28.6): expenses recorded for it (journaled and not undone) and purchase bill
 * lines for it (bill not cancelled), before VAT; and its margin: charges before tax less those costs.
 */
export function getEventCosts(ctx: TenantContext, eventId: string): Promise<EventCostsView | null> {
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select().from(event).where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.id, eventId)));
    if (!row) {
      return null;
    }
    const expenses = await tx
      .select({ id: expense.id, date: expense.businessDate, category: expenseCategory.name, description: expense.description, note: expense.note, payee: sql<string | null>`coalesce(${vendor.name}, ${expense.payee})`, totalMinor: expense.totalMinor, vatMinor: expense.vatMinor })
      .from(expense)
      .innerJoin(expenseCategory, eq(expenseCategory.id, expense.categoryId))
      .leftJoin(vendor, eq(vendor.id, expense.vendorId))
      .leftJoin(expenseReversal, eq(expenseReversal.expenseId, expense.id))
      .where(and(eq(expense.orgId, ctx.orgId), eq(expense.eventId, eventId), sql`${expense.journalEntryId} is not null`, isNull(expenseReversal.expenseId)))
      .orderBy(asc(expense.businessDate), asc(expense.createdAt));
    const billLines = await tx
      .select({ billId: purchaseBill.id, lineNo: purchaseBillLine.lineNo, date: purchaseBill.billDate, billNumber: purchaseBill.billNumber, description: purchaseBillLine.description, payee: vendor.name, amountMinor: purchaseBillLine.amountMinor })
      .from(purchaseBillLine)
      .innerJoin(purchaseBill, eq(purchaseBill.id, purchaseBillLine.billId))
      .innerJoin(vendor, eq(vendor.id, purchaseBill.vendorId))
      .leftJoin(billCancellation, eq(billCancellation.billId, purchaseBill.id))
      .where(and(eq(purchaseBillLine.orgId, ctx.orgId), eq(purchaseBillLine.eventId, eventId), isNull(billCancellation.billId)))
      .orderBy(asc(purchaseBill.billDate), asc(purchaseBillLine.lineNo));
    const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
    const items: (EventCostRow & { minor: bigint })[] = [
      ...expenses.map(e => ({ source: 'expense' as const, id: e.id, date: e.date, description: e.description ?? e.note ?? e.category, payee: e.payee, minor: e.totalMinor - e.vatMinor, amount: money(e.totalMinor - e.vatMinor) })),
      ...billLines.map(l => ({ source: 'bill' as const, id: `${l.billId}:${l.lineNo}`, date: l.date, description: l.description, payee: l.payee, minor: l.amountMinor, amount: money(l.amountMinor) })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const total = items.reduce((sum, i) => sum + i.minor, 0n);
    const closed = row.status === 'completed' || row.status === 'cancelled' || row.status === 'lost';
    let revenue: bigint;
    if (closed) {
      const result = await tx.execute(sql`select coalesce(sum(p.amount_minor), 0)::text as revenue from folio_posting p
        left join folio_posting o on o.id = p.reverses_posting_id
        where p.folio_id = ${row.folioId} and p.kind = 'charge' and (p.source = 'event' or o.source = 'event')`);
      const [posted] = (result as unknown as { rows: { revenue: string }[] }).rows;
      revenue = BigInt(posted?.revenue ?? '0');
    } else {
      revenue = (await estimateOf(tx, ctx, row, await eventCodesOf(tx, ctx))).billed.netMinor;
    }
    const margin = revenue - total;
    return {
      items: items.map(({ minor: _minor, ...item }) => item),
      total: money(total),
      revenue: money(revenue),
      estimated: !closed,
      margin: money(margin),
      marginBps: revenue > 0n ? Number((margin * 10_000n) / revenue) : null,
    };
  });
}
