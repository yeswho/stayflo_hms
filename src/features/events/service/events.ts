import type { BillingLine } from '../eventBilling';
import type { CloseEventData, DiscountData, EventFieldsData, EventStatus, EventWarning, SetEventStatusData, VenueLayout } from '../model';
import type { Shortfall } from './equipment';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import { createHouseAccount, setHouseAccountPayee } from '@/features/folio';
import { chargeCode, companyAccount, menuCategory, menuItem } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { checkTaxId } from '@/server/taxId';
import { addDays, localInstant } from '@/utils/BusinessDate';
import { bpsToPercent, toDecimalString, toMinor } from '@/utils/money';
import { bill, overDiscountLimit } from '../eventBilling';
import { OPEN_STATUSES } from '../model';
import { event, eventDay, eventLine, eventMeal, eventSequence, eventSession, venue } from '../schema';
import { cancellationDue, closeLocked, ensureFolio, eventCodesOf, postCancellation } from './billing';
import { equipmentOf, itemsOf, refuseShort, shortfallsOf, storedBookings, writeBookings } from './equipment';
import { eventTermsOf, storedAmount } from './settings';
import 'server-only';

// Event bookings (Unit 14.2, PRD FR-27.1, ARCHITECTURE §7.14, ADR-042). Saving an event replaces its
// sessions and keeps its days by date (so what later units hang on a day stays). Overlaps with other
// events' sessions come back as warnings; once both events are confirmed the overlap is refused here,
// naming the other event, and by the exclusion constraint on `event_session` when two confirms race.
// Lock order: the event row, then its sessions.

type Audit = (entry: AuditEntry) => Promise<void>;
type VenueRow = { id: string; name: string; capacities: Partial<Record<VenueLayout, number>>; isActive: boolean };
type Planned = {
  day: number;
  index: number;
  date: string;
  venueId: string;
  startsAt: Date;
  endsAt: Date;
  layout: VenueLayout;
  slot: EventFieldsData['days'][number]['sessions'][number]['slot'];
  priceMinor: bigint;
  /** Shared equipment it books (Unit 15.6). */
  equipment: { itemId: string; quantity: number }[];
};
/** The kitchen's progress on a meal (Unit 14.4), carried over when the event is saved again. */
type MealProgress = Pick<typeof eventMeal.$inferSelect, 'id' | 'status' | 'preparingAt' | 'readyAt' | 'servedAt' | 'servedBy' | 'servedPlates'>;
type PlannedMeal = { date: string; menuItemId: string; name: string; chargeCodeId: string; unitPriceMinor: bigint; serveAt: Date; plannedPlates: number; note: string | null; sort: number } & Partial<MealProgress>;
type PlannedLine = {
  kind: BillingLine['kind'];
  description: string;
  chargeCodeId: string;
  quantity: number;
  unitPriceMinor: bigint;
  dates: string[];
  discountKind: 'percent' | 'amount' | null;
  discountValue: bigint | null;
  discountReason: string | null;
  sort: number;
};
type Clash = { venueId: string; venue: string; startsAt: Date; endsAt: Date; eventNo: number; eventName: string; status: EventStatus; blocks: boolean };

/** Statuses whose sessions hold the venue against other confirmed events. */
const blocking = (status: EventStatus) => status === 'confirmed' || status === 'completed';
const sessionPath = (p: { day: number; index: number }, field: string) => `days.${p.day}.sessions.${p.index}.${field}`;

/** The event's next number at the property: an upsert whose row lock lasts until COMMIT. */
async function nextEventNo(tx: DbExecutor, ctx: TenantContext) {
  const [row] = await tx
    .insert(eventSequence)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, nextNo: 2 })
    .onConflictDoUpdate({ target: eventSequence.propertyId, set: { nextNo: sql`${eventSequence.nextNo} + 1` } })
    .returning({ nextNo: eventSequence.nextNo });
  return row!.nextNo - 1;
}

export async function lockEvent(tx: DbExecutor, ctx: TenantContext, id: string, version?: number) {
  const [row] = await tx
    .select()
    .from(event)
    .where(and(eq(event.orgId, ctx.orgId), eq(event.propertyId, ctx.propertyId), eq(event.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This event does not exist at this property.', { fieldErrors: { id: ['not_found'] } });
  }
  if (version !== undefined && row.version !== version) {
    throw new DomainError('VERSION_CONFLICT', 'Someone changed this event since you opened it.', { fieldErrors: { version: [String(row.version)] } });
  }
  return row;
}

/** The organiser as stored: a company account's name and tax ID fill what staff left blank. */
async function organiserOf(tx: DbExecutor, ctx: TenantContext, fields: EventFieldsData) {
  // The PAN goes on the event's invoices, so it must fit the property's country
  checkTaxId(ctx.country, 'organiserPan', fields.organiserPan);
  if (!fields.companyAccountId) {
    return { companyAccountId: null, organiserName: fields.organiserName, organiserPan: fields.organiserPan };
  }
  const [account] = await tx
    .select({ name: companyAccount.name, taxId: companyAccount.taxId, isActive: companyAccount.isActive, kind: companyAccount.kind })
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, ctx.orgId), eq(companyAccount.propertyId, ctx.propertyId), eq(companyAccount.id, fields.companyAccountId)));
  if (!account?.isActive || account.kind === 'ota') {
    throw new DomainError('NOT_FOUND', 'This company account does not exist or is inactive.', { fieldErrors: { companyAccountId: ['not_found'] } });
  }
  return {
    companyAccountId: fields.companyAccountId,
    organiserName: fields.organiserName.length >= 2 ? fields.organiserName : account.name,
    organiserPan: fields.organiserPan ?? account.taxId,
  };
}

/**
 * Checks the days and sessions and turns them into instants in the property's time zone. A day before the
 * business date, or an inactive venue, is accepted only when the event already had it.
 */
async function planOf(tx: DbExecutor, ctx: TenantContext, fields: EventFieldsData, before: { dates: Set<string>; venueIds: Set<string> } | null) {
  const ids = [...new Set(fields.days.flatMap(d => d.sessions.map(s => s.venueId)))];
  const rows: VenueRow[] = await tx
    .select({ id: venue.id, name: venue.name, capacities: venue.capacities, isActive: venue.isActive })
    .from(venue)
    .where(and(eq(venue.orgId, ctx.orgId), eq(venue.propertyId, ctx.propertyId), inArray(venue.id, ids)));
  const venues = new Map(rows.map(v => [v.id, v]));
  const planned: Planned[] = [];

  fields.days.forEach((day, d) => {
    if (day.date < ctx.businessDate && !before?.dates.has(day.date)) {
      throw new DomainError('VALIDATION_ERROR', 'This day is before the business date.', { fieldErrors: { [`days.${d}.date`]: ['past'], businessDate: [ctx.businessDate] } });
    }
    if (day.actual !== null && day.date > ctx.businessDate) {
      throw new DomainError('VALIDATION_ERROR', 'The actual headcount is taken on or after the day.', { fieldErrors: { [`days.${d}.actual`]: ['future'] } });
    }
    day.sessions.forEach((session, index) => {
      const at = { day: d, index };
      const place = venues.get(session.venueId);
      if (!place) {
        throw new DomainError('NOT_FOUND', 'This venue does not exist at this property.', { fieldErrors: { [sessionPath(at, 'venueId')]: ['not_found'] } });
      }
      if (!place.isActive && !before?.venueIds.has(place.id)) {
        throw new DomainError('CONFLICT', 'This venue is inactive.', { fieldErrors: { [sessionPath(at, 'venueId')]: ['inactive'] } });
      }
      if (!place.capacities[session.layout]) {
        throw new DomainError('VALIDATION_ERROR', 'This venue isn\'t set up for this layout.', { fieldErrors: { [sessionPath(at, 'layout')]: ['not_offered'] } });
      }
      const startsAt = localInstant(day.date, session.start, ctx.timezone);
      // An end at or before the start is the next day's: an evening past midnight
      const endsAt = localInstant(session.end > session.start ? day.date : addDays(day.date, 1), session.end, ctx.timezone);
      const mine = planned.find(p => p.venueId === session.venueId && p.startsAt < endsAt && startsAt < p.endsAt);
      if (mine) {
        throw new DomainError('VALIDATION_ERROR', 'This session overlaps another of the event\'s in the same venue.', { fieldErrors: { [sessionPath(at, 'start')]: ['overlap'] } });
      }
      planned.push({ ...at, date: day.date, venueId: session.venueId, startsAt, endsAt, layout: session.layout, slot: session.slot, priceMinor: toMinor(session.price, ctx.currency), equipment: session.equipment });
    });
  });
  return { planned, venues };
}

/**
 * The day's meals (FR-27.2): catering items only, with their name, charge code and price per plate as they
 * are now, or as the event already had them for the same item on the same day. An item switched off since
 * is accepted only when the event already has it.
 */
async function mealsOf(tx: DbExecutor, ctx: TenantContext, fields: EventFieldsData, eventId: string | null): Promise<PlannedMeal[]> {
  const ids = [...new Set(fields.days.flatMap(d => d.meals.map(m => m.menuItemId)))];
  if (ids.length === 0) {
    return [];
  }
  const items = await tx
    .select({ id: menuItem.id, name: menuItem.name, chargeCodeId: menuItem.chargeCodeId, priceMinor: menuItem.priceMinor, isActive: menuItem.isActive, kind: menuCategory.kind, categoryActive: menuCategory.isActive })
    .from(menuItem)
    .innerJoin(menuCategory, and(eq(menuCategory.orgId, menuItem.orgId), eq(menuCategory.id, menuItem.categoryId)))
    .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId), inArray(menuItem.id, ids)));
  const byId = new Map(items.map(item => [item.id, item]));
  const stored = eventId
    ? await tx
        .select({
          id: eventMeal.id,
          date: eventDay.date,
          menuItemId: eventMeal.menuItemId,
          name: eventMeal.name,
          chargeCodeId: eventMeal.chargeCodeId,
          unitPriceMinor: eventMeal.unitPriceMinor,
          status: eventMeal.status,
          preparingAt: eventMeal.preparingAt,
          readyAt: eventMeal.readyAt,
          servedAt: eventMeal.servedAt,
          servedBy: eventMeal.servedBy,
          servedPlates: eventMeal.servedPlates,
        })
        .from(eventMeal)
        .innerJoin(eventDay, eq(eventDay.id, eventMeal.eventDayId))
        .where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.eventId, eventId)))
        .orderBy(eventMeal.serveAt, eventMeal.sort)
    : [];
  // A meal that stays on its day (the same item, in order when it is served twice) keeps its id, its price
  // snapshot and how far the kitchen has got with it, so the kitchen's board stays valid across a save
  const kept = new Map<string, typeof stored>();
  for (const m of stored) {
    const key = `${m.date}|${m.menuItemId}`;
    kept.set(key, [...(kept.get(key) ?? []), m]);
  }
  const onEvent = new Set(stored.map(m => m.menuItemId));
  const meals: PlannedMeal[] = [];
  fields.days.forEach((day, d) => {
    day.meals.forEach((meal, i) => {
      const path = `days.${d}.meals.${i}.menuItemId`;
      const item = byId.get(meal.menuItemId);
      if (!item) {
        throw new DomainError('NOT_FOUND', 'This menu item does not exist at this property.', { fieldErrors: { [path]: ['not_found'] } });
      }
      if (item.kind !== 'catering') {
        throw new DomainError('VALIDATION_ERROR', 'Event meals use catering items only.', { fieldErrors: { [path]: ['not_catering'] } });
      }
      if ((!item.isActive || !item.categoryActive) && !onEvent.has(item.id)) {
        throw new DomainError('CONFLICT', 'This menu item is switched off.', { fieldErrors: { [path]: ['inactive'] } });
      }
      const previous = kept.get(`${day.date}|${item.id}`)?.shift();
      const snapshot = previous ?? { name: item.name, chargeCodeId: item.chargeCodeId, unitPriceMinor: item.priceMinor };
      const progress: Partial<MealProgress> = previous
        ? { id: previous.id, status: previous.status, preparingAt: previous.preparingAt, readyAt: previous.readyAt, servedAt: previous.servedAt, servedBy: previous.servedBy, servedPlates: previous.servedPlates }
        : {};
      meals.push({ date: day.date, menuItemId: item.id, name: snapshot.name, chargeCodeId: snapshot.chargeCodeId, unitPriceMinor: snapshot.unitPriceMinor, serveAt: localInstant(day.date, meal.time, ctx.timezone), plannedPlates: meal.plates, note: meal.note, sort: i, ...progress });
    });
  });
  return meals;
}

/** A discount as stored: kind, basis points or minor units, and its reason. */
function discountColumns(ctx: TenantContext, discount: DiscountData | null, field: string) {
  if (!discount) {
    return { discountKind: null, discountValue: null, discountReason: null };
  }
  return { discountKind: discount.kind, discountValue: storedAmount(ctx, discount, field), discountReason: discount.reason };
}

/** The event's other charges (FR-27.2): each under an active charge code for food, drink or other services. */
async function linesOf(tx: DbExecutor, ctx: TenantContext, fields: EventFieldsData): Promise<PlannedLine[]> {
  const ids = [...new Set(fields.lines.map(l => l.chargeCodeId))];
  const codes = ids.length === 0
    ? []
    : await tx
        .select({ id: chargeCode.id, category: chargeCode.category, isActive: chargeCode.isActive, systemKey: chargeCode.systemKey })
        .from(chargeCode)
        .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), inArray(chargeCode.id, ids)));
  const byId = new Map(codes.map(code => [code.id, code]));
  return fields.lines.map((line, i) => {
    const path = `lines.${i}.chargeCodeId`;
    const code = byId.get(line.chargeCodeId);
    if (!code) {
      throw new DomainError('NOT_FOUND', 'That charge code does not exist at this property.', { fieldErrors: { [path]: ['not_found'] } });
    }
    if ((code.category !== 'misc' && code.category !== 'fnb') || code.systemKey === 'cancellation_fee' || code.systemKey === 'event_cancellation_fee') {
      throw new DomainError('VALIDATION_ERROR', 'Event charges use a food, drink or other services charge code.', { fieldErrors: { [path]: ['not_allowed'] } });
    }
    if (!code.isActive) {
      throw new DomainError('VALIDATION_ERROR', 'That charge code is switched off.', { fieldErrors: { [path]: ['inactive'] } });
    }
    return {
      kind: line.kind,
      description: line.description,
      chargeCodeId: line.chargeCodeId,
      quantity: line.kind === 'package' ? 1 : line.quantity,
      unitPriceMinor: toMinor(line.price, ctx.currency),
      dates: line.kind === 'package' ? [...new Set(line.dates)].sort() : [],
      ...discountColumns(ctx, line.discount, `lines.${i}.discount.value`),
      sort: i,
    };
  });
}

/** Which discounts an event gives, to tell a change of discount from a save that leaves them as they were. */
const discountKey = (ev: { discountKind: string | null; discountValue: bigint | null; discountReason: string | null }, lines: readonly { discountKind: string | null; discountValue: bigint | null; discountReason: string | null }[]) =>
  JSON.stringify([ev, ...lines].map(d => (d.discountKind ? [d.discountKind, String(d.discountValue), d.discountReason] : null)));

/**
 * The front desk discount limit (FR-27.3): a save that changes the discounts and leaves every discount
 * together above the property's share of the charges before tax needs `event.discount`.
 */
async function checkDiscountLimit(tx: DbExecutor, ctx: TenantContext, fields: EventFieldsData, plan: { sessions: Planned[]; meals: PlannedMeal[]; lines: PlannedLine[]; discount: ReturnType<typeof discountColumns> }, storedKey: string | null) {
  const key = discountKey(plan.discount, plan.lines);
  if (key === storedKey || (!plan.discount.discountKind && plan.lines.every(l => !l.discountKind)) || can(ctx, 'event.discount')) {
    return;
  }
  const asDiscount = (d: { discountKind: 'percent' | 'amount' | null; discountValue: bigint | null }) => (d.discountKind === null || d.discountValue === null ? null : d.discountKind === 'percent' ? { kind: 'percent' as const, bps: Number(d.discountValue) } : { kind: 'amount' as const, minor: d.discountValue });
  const billed = bill({
    days: fields.days,
    sessions: plan.sessions.map((s, i) => ({ ref: `s${i}`, date: s.date, venue: '', priceMinor: s.priceMinor, chargeCodeId: null })),
    meals: plan.meals.map((m, i) => ({ ref: `m${i}`, date: m.date, name: m.name, plannedPlates: m.plannedPlates, servedPlates: null, unitPriceMinor: m.unitPriceMinor, chargeCodeId: null })),
    lines: plan.lines.map((l, i) => ({ ref: `l${i}`, kind: l.kind, description: l.description, chargeCodeId: null, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, dates: l.dates, discount: asDiscount(l) })),
    discount: asDiscount(plan.discount),
  });
  const { discountLimitBps } = await eventTermsOf(tx, ctx);
  if (overDiscountLimit(billed, discountLimitBps)) {
    throw new DomainError('FORBIDDEN', `This discount is above the front desk limit of ${bpsToPercent(discountLimitBps)} %. A manager has to give it.`, { fieldErrors: { discount: ['over_limit'], limit: [bpsToPercent(discountLimitBps)] } });
  }
}

/** Sessions of other events still on (open or completed) that share a venue and time with `planned`. */
async function clashesWith(tx: DbExecutor, ctx: TenantContext, eventId: string | null, planned: Planned[]): Promise<Clash[]> {
  if (planned.length === 0) {
    return [];
  }
  const overlaps = planned.map(p => sql`(${eventSession.venueId} = ${p.venueId} and ${eventSession.during} && tstzrange(${p.startsAt.toISOString()}::timestamptz, ${p.endsAt.toISOString()}::timestamptz, '[)'))`);
  const rows = await tx
    .select({ venueId: eventSession.venueId, venue: venue.name, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, eventNo: event.eventNo, eventName: event.name, status: event.status, blocks: eventSession.blocksVenue })
    .from(eventSession)
    .innerJoin(event, eq(event.id, eventSession.eventId))
    .innerJoin(venue, eq(venue.id, eventSession.venueId))
    .where(and(
      eq(eventSession.orgId, ctx.orgId),
      eq(eventSession.propertyId, ctx.propertyId),
      eventId ? ne(eventSession.eventId, eventId) : undefined,
      notInArray(event.status, ['cancelled', 'lost']),
      or(...overlaps),
    ))
    .orderBy(eventSession.startsAt);
  return rows;
}

/** The date of the planned session a clash overlaps, to name it. */
const clashDate = (planned: Planned[], clash: Clash) => planned.find(p => p.venueId === clash.venueId && p.startsAt < clash.endsAt && clash.startsAt < p.endsAt)?.date ?? '';

/** A confirmed event can't share a venue with another confirmed one: CONFLICT naming the first clash. */
function refuseBlocked(planned: Planned[], clashes: Clash[]) {
  const taken = clashes.find(c => c.blocks);
  if (taken) {
    throw new DomainError('CONFLICT', `${taken.venue} is booked by event ${taken.eventNo} at that time.`, {
      fieldErrors: { venueId: ['taken'], eventNo: [String(taken.eventNo)], eventName: [taken.eventName], venue: [taken.venue], date: [clashDate(planned, taken)] },
    });
  }
}

function warningsOf(fields: EventFieldsData, planned: Planned[], venues: Map<string, VenueRow>, clashes: Clash[], short: Shortfall[]): EventWarning[] {
  const warnings: EventWarning[] = [];
  const named = new Set<string>();
  for (const clash of clashes) {
    const date = clashDate(planned, clash);
    const key = `${clash.eventNo}|${clash.venueId}|${date}`;
    if (!named.has(key)) {
      named.add(key);
      warnings.push({ kind: 'clash', date, venue: clash.venue, eventNo: clash.eventNo, eventName: clash.eventName, status: clash.status });
    }
  }
  for (const p of planned) {
    const seats = venues.get(p.venueId)!.capacities[p.layout]!;
    const guaranteed = fields.days[p.day]!.guaranteed;
    if (guaranteed > seats) {
      warnings.push({ kind: 'capacity', date: p.date, venue: venues.get(p.venueId)!.name, layout: p.layout, seats, guaranteed });
    }
  }
  warnings.push(...equipmentWarnings(short));
  return warnings;
}

/** One warning per item and day where sessions overlapping in time book more than is owned (Unit 15.6). */
function equipmentWarnings(short: Shortfall[]): EventWarning[] {
  const seen = new Map<string, EventWarning & { kind: 'equipment' }>();
  for (const f of short) {
    const key = `${f.itemId}|${f.date}`;
    const known = seen.get(key);
    if (!known || known.booked < f.booked) {
      seen.set(key, { kind: 'equipment', date: f.date, item: f.item, itemNe: f.itemNe, owned: f.owned, booked: f.booked, events: f.events });
    }
  }
  return [...seen.values()];
}

/**
 * Writes the days (kept by date: headcounts updated, missing days removed, new ones added) and replaces the
 * sessions, holding the venue when `blocks` (the event is confirmed).
 */
async function writeDays(tx: DbExecutor, ctx: TenantContext, eventId: string, fields: EventFieldsData, plan: { sessions: Planned[]; meals: PlannedMeal[]; lines: PlannedLine[] }, blocks: boolean) {
  const planned = plan.sessions;
  const stored = await tx.select({ id: eventDay.id, date: eventDay.date }).from(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), eq(eventDay.eventId, eventId)));
  const wanted = new Set(fields.days.map(d => d.date));
  await tx.delete(eventSession).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, eventId)));
  await tx.delete(eventMeal).where(and(eq(eventMeal.orgId, ctx.orgId), eq(eventMeal.eventId, eventId)));
  await tx.delete(eventLine).where(and(eq(eventLine.orgId, ctx.orgId), eq(eventLine.eventId, eventId)));
  const gone = stored.filter(d => !wanted.has(d.date)).map(d => d.id);
  if (gone.length > 0) {
    await tx.delete(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), inArray(eventDay.id, gone)));
  }
  const dayIds = new Map(stored.filter(d => wanted.has(d.date)).map(d => [d.date, d.id]));
  for (const day of fields.days) {
    const counts = { expected: day.expected, guaranteed: day.guaranteed, actual: day.actual };
    const id = dayIds.get(day.date);
    if (id) {
      await tx.update(eventDay).set(counts).where(eq(eventDay.id, id));
    } else {
      const [row] = await tx.insert(eventDay).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventId, date: day.date, ...counts }).returning({ id: eventDay.id });
      dayIds.set(day.date, row!.id);
    }
  }
  if (planned.length > 0) {
    const inserted = await tx.insert(eventSession).values(planned.map(p => ({
      orgId: ctx.orgId,
      propertyId: ctx.propertyId,
      eventDayId: dayIds.get(p.date)!,
      eventId,
      venueId: p.venueId,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      layout: p.layout,
      slot: p.slot,
      priceMinor: p.priceMinor,
      blocksVenue: blocks,
      sort: p.index,
    }))).returning({ id: eventSession.id });
    await writeBookings(tx, ctx, inserted.map(r => r.id), planned);
  }
  if (plan.meals.length > 0) {
    await tx.insert(eventMeal).values(plan.meals.map(m => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventDayId: dayIds.get(m.date)!, eventId, ...m })));
  }
  if (plan.lines.length > 0) {
    await tx.insert(eventLine).values(plan.lines.map(l => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventId, ...l })));
  }
}

/** What the audit keeps of an event: its fields, days and sessions (prices as decimal strings). */
function snapshot(ctx: TenantContext, fields: EventFieldsData, organiser: { organiserName: string; organiserPan: string | null; companyAccountId: string | null }) {
  const money = (minor: bigint) => toDecimalString(minor, ctx.currency);
  return {
    discount: fields.discount,
    freeCancelUntil: fields.freeCancelUntil,
    cancelFee: fields.cancelFee,
    lines: fields.lines.map(l => ({ kind: l.kind, description: l.description, chargeCodeId: l.chargeCodeId, quantity: l.quantity, price: money(toMinor(l.price, ctx.currency)), dates: l.dates, discount: l.discount })),
    name: fields.name,
    type: fields.type,
    ...organiser,
    contactName: fields.contactName,
    days: fields.days.map(d => ({
      date: d.date,
      expected: d.expected,
      guaranteed: d.guaranteed,
      actual: d.actual,
      sessions: d.sessions.map(s => ({ venueId: s.venueId, start: s.start, end: s.end, layout: s.layout, price: money(toMinor(s.price, ctx.currency)) })),
      meals: d.meals,
    })),
  };
}

/** The cancellation fee as stored: as typed, else `fallback` (the property's default, or what the event had). */
function feeColumns(ctx: TenantContext, fields: EventFieldsData, fallback: { cancelFeeKind: 'percent' | 'amount'; cancelFeeValue: bigint }) {
  return fields.cancelFee ? { cancelFeeKind: fields.cancelFee.kind, cancelFeeValue: storedAmount(ctx, fields.cancelFee, 'cancelFee.value') } : fallback;
}

function columnsOf(ctx: TenantContext, fields: EventFieldsData, organiser: Awaited<ReturnType<typeof organiserOf>>) {
  return {
    ...discountColumns(ctx, fields.discount, 'discount.value'),
    freeCancelUntil: fields.freeCancelUntil,
    name: fields.name,
    type: fields.type,
    ...organiser,
    contactName: fields.contactName,
    contactPhone: fields.contactPhone,
    contactEmail: fields.contactEmail,
    notes: fields.notes,
    specialRequests: fields.specialRequests,
  };
}

/** The property's default cancellation fee, as an event stores it. */
async function defaultFee(tx: DbExecutor, ctx: TenantContext) {
  const { cancelFee } = await eventTermsOf(tx, ctx);
  return cancelFee.kind === 'percent' ? { cancelFeeKind: 'percent' as const, cancelFeeValue: BigInt(cancelFee.bps) } : { cancelFeeKind: 'amount' as const, cancelFeeValue: cancelFee.minor };
}

/** A new event, as an enquiry, with its days and sessions. Overlaps and over-capacity come back as warnings. */
export async function createEvent(ctx: TenantContext, tx: DbExecutor, fields: EventFieldsData, audit: Audit) {
  const organiser = await organiserOf(tx, ctx, fields);
  const { planned, venues } = await planOf(tx, ctx, fields, null);
  const plan = { sessions: planned, meals: await mealsOf(tx, ctx, fields, null), lines: await linesOf(tx, ctx, fields), discount: discountColumns(ctx, fields.discount, 'discount.value') };
  await checkDiscountLimit(tx, ctx, fields, plan, null);
  const clashes = await clashesWith(tx, ctx, null, planned);
  const short = await shortfallsOf(tx, ctx, null, planned, await equipmentOf(tx, ctx, planned, null), false);
  const eventNo = await nextEventNo(tx, ctx);
  // Every event has its own account (FR-27.3): advances are payments on it, and closing posts to it
  const account = await createHouseAccount(ctx, tx, { payeeName: organiser.organiserName, payeePan: organiser.organiserPan }, audit);
  const [row] = await tx
    .insert(event)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventNo, ...columnsOf(ctx, fields, organiser), ...feeColumns(ctx, fields, await defaultFee(tx, ctx)), folioId: account.id, createdBy: ctx.userId })
    .returning({ id: event.id, version: event.version });
  await writeDays(tx, ctx, row!.id, fields, plan, false);
  await audit({ action: 'event.create', entityType: 'event', entityId: row!.id, after: { eventNo, folioId: account.id, ...snapshot(ctx, fields, organiser) } });
  return { id: row!.id, eventNo, version: row!.version, warnings: warningsOf(fields, planned, venues, clashes, short) };
}

/** Saves an open event's fields, days and sessions. A confirmed event's sessions must stay clear of other confirmed ones. */
export async function updateEvent(ctx: TenantContext, tx: DbExecutor, input: { id: string; version: number; event: EventFieldsData }, audit: Audit) {
  const before = await lockEvent(tx, ctx, input.id, input.version);
  if (!(OPEN_STATUSES as readonly string[]).includes(before.status)) {
    throw new DomainError('CONFLICT', 'This event is over and can\'t change.', { fieldErrors: { status: [before.status] } });
  }
  const fields = input.event;
  const storedDays = await tx.select({ date: eventDay.date }).from(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), eq(eventDay.eventId, before.id)));
  const storedVenues = await tx.select({ venueId: eventSession.venueId }).from(eventSession).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, before.id)));
  const organiser = await organiserOf(tx, ctx, fields);
  const { planned, venues } = await planOf(tx, ctx, fields, { dates: new Set(storedDays.map(d => d.date)), venueIds: new Set(storedVenues.map(s => s.venueId)) });
  const plan = { sessions: planned, meals: await mealsOf(tx, ctx, fields, before.id), lines: await linesOf(tx, ctx, fields), discount: discountColumns(ctx, fields.discount, 'discount.value') };
  const storedLines = await tx.select({ discountKind: eventLine.discountKind, discountValue: eventLine.discountValue, discountReason: eventLine.discountReason }).from(eventLine).where(and(eq(eventLine.orgId, ctx.orgId), eq(eventLine.eventId, before.id))).orderBy(eventLine.sort);
  await checkDiscountLimit(tx, ctx, fields, plan, discountKey(before, storedLines));
  const clashes = await clashesWith(tx, ctx, before.id, planned);
  const holds = blocking(before.status);
  const items = await equipmentOf(tx, ctx, planned, before.id);
  if (holds) {
    refuseBlocked(planned, clashes);
    refuseShort(await shortfallsOf(tx, ctx, before.id, planned, items, true));
  }
  const short = await shortfallsOf(tx, ctx, before.id, planned, items, false);
  const [row] = await tx
    .update(event)
    .set({ ...columnsOf(ctx, fields, organiser), ...feeColumns(ctx, fields, before), version: sql`${event.version} + 1` })
    .where(eq(event.id, before.id))
    .returning({ version: event.version });
  await writeDays(tx, ctx, before.id, fields, plan, holds);
  const folioId = await ensureFolio(tx, ctx, { ...before, ...organiser }, audit);
  if (organiser.organiserName !== before.organiserName || organiser.organiserPan !== before.organiserPan) {
    await setHouseAccountPayee(tx, ctx, folioId, { payeeName: organiser.organiserName, payeePan: organiser.organiserPan });
  }
  await audit({
    action: 'event.update',
    entityType: 'event',
    entityId: before.id,
    before: { name: before.name, type: before.type, organiserName: before.organiserName, days: storedDays.map(d => d.date), discountKind: before.discountKind, discountValue: before.discountValue?.toString() ?? null, discountReason: before.discountReason },
    after: snapshot(ctx, fields, organiser),
  });
  return { id: before.id, eventNo: before.eventNo, version: row!.version, warnings: warningsOf(fields, planned, venues, clashes, short).filter(w => !holds || w.kind !== 'clash' || !blocking(w.status)) };
}

/** From which statuses each change may be made (FR-27.1). Tentative to tentative extends the option. */
const FROM: Record<SetEventStatusData['status'], readonly EventStatus[]> = {
  enquiry: ['tentative'],
  tentative: ['enquiry', 'tentative'],
  confirmed: ['enquiry', 'tentative'],
  cancelled: OPEN_STATUSES,
  lost: OPEN_STATUSES,
};

/**
 * Moves an event through enquiry → tentative (option date) → confirmed, or ends it as cancelled or lost with
 * a reason. Confirming makes its sessions hold their venues; ending it lets them go.
 */
export async function setEventStatus(ctx: TenantContext, tx: DbExecutor, input: SetEventStatusData, audit: Audit) {
  const before = await lockEvent(tx, ctx, input.id, input.version);
  if (!FROM[input.status].includes(before.status)) {
    throw new DomainError('CONFLICT', `An event that is ${before.status} can't become ${input.status}.`, { fieldErrors: { status: [before.status] } });
  }
  const optionDate = input.status === 'tentative' ? input.optionDate : null;
  if (optionDate !== null && optionDate < ctx.businessDate) {
    throw new DomainError('VALIDATION_ERROR', 'A hold can\'t end before the business date.', { fieldErrors: { optionDate: ['past'], businessDate: [ctx.businessDate] } });
  }
  const sessions = await tx
    .select({ id: eventSession.id, venueId: eventSession.venueId, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, date: eventDay.date })
    .from(eventSession)
    .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
    .where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, before.id)))
    .for('update', { of: eventSession });
  const holds = blocking(input.status);
  if (holds) {
    const planned = sessions.map((s, index) => ({ ...s, day: 0, index, layout: 'theatre' as const, slot: 'custom' as const, priceMinor: 0n, equipment: [] }));
    refuseBlocked(planned, await clashesWith(tx, ctx, before.id, planned));
    // Confirming is refused while other confirmed events already have the shared equipment it books
    const booked = await storedBookings(tx, ctx, before.id);
    refuseShort(await shortfallsOf(tx, ctx, before.id, booked, await itemsOf(tx, ctx, booked), true));
  }
  if (holds !== blocking(before.status) && sessions.length > 0) {
    await tx.update(eventSession).set({ blocksVenue: holds }).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, before.id)));
  }
  const reason = input.status === 'cancelled' || input.status === 'lost' ? input.reason : null;
  // A late cancellation charges its fee to the event's account (FR-27.3), unless a manager waives it
  let fee: { feeMinor: bigint; posted: { postingId: string; totalMinor: bigint } | null; waived: string | null } | null = null;
  if (input.status === 'cancelled') {
    const codes = await eventCodesOf(tx, ctx);
    const due = await cancellationDue(tx, ctx, before, codes);
    if (due.feeMinor > 0n && input.waiveFeeReason) {
      if (!can(ctx, 'event.discount')) {
        throw new DomainError('FORBIDDEN', 'Waiving the cancellation fee needs a manager.', { fieldErrors: { waiveFeeReason: ['forbidden'] } });
      }
      fee = { feeMinor: due.feeMinor, posted: null, waived: input.waiveFeeReason };
    } else if (due.feeMinor > 0n) {
      fee = { feeMinor: due.feeMinor, posted: await postCancellation(tx, ctx, before, due.feeMinor, codes, audit), waived: null };
    }
  }
  const [row] = await tx
    .update(event)
    .set({ status: input.status, optionDate, statusReason: reason, cancelFeeWaivedReason: fee?.waived ?? null, version: sql`${event.version} + 1` })
    .where(eq(event.id, before.id))
    .returning({ version: event.version });
  await audit({
    action: 'event.set_status',
    entityType: 'event',
    entityId: before.id,
    before: { status: before.status, optionDate: before.optionDate },
    after: {
      status: input.status,
      optionDate,
      ...(fee && { cancelFeeMinor: fee.feeMinor.toString(), cancelFeePostingId: fee.posted?.postingId ?? null, cancelFeeTotalMinor: fee.posted?.totalMinor.toString() ?? null, cancelFeeWaivedReason: fee.waived }),
    },
    reason: reason ?? undefined,
  });
  return { id: before.id, status: input.status, version: row!.version, cancelFee: fee ? { feeMinor: fee.feeMinor.toString(), totalMinor: fee.posted?.totalMinor.toString() ?? null, waived: fee.waived !== null } : null };
}

/** Closes a confirmed event after its last day, posting every charge to its account (FR-27.3). */
export async function closeEvent(ctx: TenantContext, tx: DbExecutor, input: CloseEventData, audit: Audit) {
  const before = await lockEvent(tx, ctx, input.id, input.version);
  return closeLocked(ctx, tx, before, input, audit);
}

/**
 * What the event screen warns about now (FR-27.1): its sessions' overlaps with other events still on, and
 * days whose guaranteed headcount is above the layout's seats. A confirmed event can't clash with another
 * confirmed one, so those never show.
 */
export async function warningsFor(tx: DbExecutor, ctx: TenantContext, eventId: string): Promise<EventWarning[]> {
  const rows = await tx
    .select({ venueId: eventSession.venueId, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, layout: eventSession.layout, date: eventDay.date, guaranteed: eventDay.guaranteed, venue: venue.name, capacities: venue.capacities })
    .from(eventSession)
    .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
    .innerJoin(venue, eq(venue.id, eventSession.venueId))
    .where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, eventId)))
    .orderBy(eventSession.startsAt);
  const planned = rows.map((r, index) => ({ day: 0, index, date: r.date, venueId: r.venueId, startsAt: r.startsAt, endsAt: r.endsAt, layout: r.layout, slot: 'custom' as const, priceMinor: 0n, equipment: [] }));
  const warnings: EventWarning[] = [];
  const named = new Set<string>();
  for (const clash of await clashesWith(tx, ctx, eventId, planned)) {
    const date = clashDate(planned, clash);
    const key = `${clash.eventNo}|${clash.venueId}|${date}`;
    if (!named.has(key)) {
      named.add(key);
      warnings.push({ kind: 'clash', date, venue: clash.venue, eventNo: clash.eventNo, eventName: clash.eventName, status: clash.status });
    }
  }
  for (const r of rows) {
    const seats = r.capacities[r.layout];
    if (seats !== undefined && r.guaranteed > seats) {
      warnings.push({ kind: 'capacity', date: r.date, venue: r.venue, layout: r.layout, seats, guaranteed: r.guaranteed });
    }
  }
  const booked = await storedBookings(tx, ctx, eventId);
  warnings.push(...equipmentWarnings(await shortfallsOf(tx, ctx, eventId, booked, await itemsOf(tx, ctx, booked), false)));
  return warnings;
}
