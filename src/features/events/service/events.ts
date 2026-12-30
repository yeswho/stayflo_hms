import type { EventFieldsData, EventStatus, EventWarning, SetEventStatusData, VenueLayout } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import { companyAccount } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { addDays, localInstant } from '@/utils/BusinessDate';
import { toDecimalString, toMinor } from '@/utils/money';
import { OPEN_STATUSES } from '../model';
import { event, eventDay, eventSequence, eventSession, venue } from '../schema';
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

async function lockEvent(tx: DbExecutor, ctx: TenantContext, id: string, version?: number) {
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
      planned.push({ ...at, date: day.date, venueId: session.venueId, startsAt, endsAt, layout: session.layout, slot: session.slot, priceMinor: toMinor(session.price, ctx.currency) });
    });
  });
  return { planned, venues };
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

function warningsOf(fields: EventFieldsData, planned: Planned[], venues: Map<string, VenueRow>, clashes: Clash[]): EventWarning[] {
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
  return warnings;
}

/**
 * Writes the days (kept by date: headcounts updated, missing days removed, new ones added) and replaces the
 * sessions, holding the venue when `blocks` (the event is confirmed).
 */
async function writeDays(tx: DbExecutor, ctx: TenantContext, eventId: string, fields: EventFieldsData, planned: Planned[], blocks: boolean) {
  const stored = await tx.select({ id: eventDay.id, date: eventDay.date }).from(eventDay).where(and(eq(eventDay.orgId, ctx.orgId), eq(eventDay.eventId, eventId)));
  const wanted = new Set(fields.days.map(d => d.date));
  await tx.delete(eventSession).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, eventId)));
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
    await tx.insert(eventSession).values(planned.map(p => ({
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
    })));
  }
}

/** What the audit keeps of an event: its fields, days and sessions (prices as decimal strings). */
function snapshot(ctx: TenantContext, fields: EventFieldsData, organiser: { organiserName: string; organiserPan: string | null; companyAccountId: string | null }) {
  return {
    name: fields.name,
    type: fields.type,
    ...organiser,
    contactName: fields.contactName,
    days: fields.days.map(d => ({
      date: d.date,
      expected: d.expected,
      guaranteed: d.guaranteed,
      actual: d.actual,
      sessions: d.sessions.map(s => ({ venueId: s.venueId, start: s.start, end: s.end, layout: s.layout, price: toDecimalString(toMinor(s.price, ctx.currency), ctx.currency) })),
    })),
  };
}

function columnsOf(fields: EventFieldsData, organiser: Awaited<ReturnType<typeof organiserOf>>) {
  return {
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

/** A new event, as an enquiry, with its days and sessions. Overlaps and over-capacity come back as warnings. */
export async function createEvent(ctx: TenantContext, tx: DbExecutor, fields: EventFieldsData, audit: Audit) {
  const organiser = await organiserOf(tx, ctx, fields);
  const { planned, venues } = await planOf(tx, ctx, fields, null);
  const clashes = await clashesWith(tx, ctx, null, planned);
  const eventNo = await nextEventNo(tx, ctx);
  const [row] = await tx
    .insert(event)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventNo, ...columnsOf(fields, organiser), createdBy: ctx.userId })
    .returning({ id: event.id, version: event.version });
  await writeDays(tx, ctx, row!.id, fields, planned, false);
  await audit({ action: 'event.create', entityType: 'event', entityId: row!.id, after: { eventNo, ...snapshot(ctx, fields, organiser) } });
  return { id: row!.id, eventNo, version: row!.version, warnings: warningsOf(fields, planned, venues, clashes) };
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
  const clashes = await clashesWith(tx, ctx, before.id, planned);
  const holds = blocking(before.status);
  if (holds) {
    refuseBlocked(planned, clashes);
  }
  const [row] = await tx
    .update(event)
    .set({ ...columnsOf(fields, organiser), version: sql`${event.version} + 1` })
    .where(eq(event.id, before.id))
    .returning({ version: event.version });
  await writeDays(tx, ctx, before.id, fields, planned, holds);
  await audit({
    action: 'event.update',
    entityType: 'event',
    entityId: before.id,
    before: { name: before.name, type: before.type, organiserName: before.organiserName, days: storedDays.map(d => d.date) },
    after: snapshot(ctx, fields, organiser),
  });
  return { id: before.id, eventNo: before.eventNo, version: row!.version, warnings: warningsOf(fields, planned, venues, clashes).filter(w => !holds || w.kind !== 'clash' || !blocking(w.status)) };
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
    throw new DomainError('VALIDATION_ERROR', 'The option date is before the business date.', { fieldErrors: { optionDate: ['past'], businessDate: [ctx.businessDate] } });
  }
  const sessions = await tx
    .select({ id: eventSession.id, venueId: eventSession.venueId, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, date: eventDay.date })
    .from(eventSession)
    .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
    .where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, before.id)))
    .for('update', { of: eventSession });
  const holds = blocking(input.status);
  if (holds) {
    const planned = sessions.map((s, index) => ({ ...s, day: 0, index, layout: 'theatre' as const, slot: 'custom' as const, priceMinor: 0n }));
    refuseBlocked(planned, await clashesWith(tx, ctx, before.id, planned));
  }
  if (holds !== blocking(before.status) && sessions.length > 0) {
    await tx.update(eventSession).set({ blocksVenue: holds }).where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, before.id)));
  }
  const reason = input.status === 'cancelled' || input.status === 'lost' ? input.reason : null;
  const [row] = await tx
    .update(event)
    .set({ status: input.status, optionDate, statusReason: reason, version: sql`${event.version} + 1` })
    .where(eq(event.id, before.id))
    .returning({ version: event.version });
  await audit({
    action: 'event.set_status',
    entityType: 'event',
    entityId: before.id,
    before: { status: before.status, optionDate: before.optionDate },
    after: { status: input.status, optionDate },
    reason: reason ?? undefined,
  });
  return { id: before.id, status: input.status, version: row!.version };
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
  const planned = rows.map((r, index) => ({ day: 0, index, date: r.date, venueId: r.venueId, startsAt: r.startsAt, endsAt: r.endsAt, layout: r.layout, slot: 'custom' as const, priceMinor: 0n }));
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
  return warnings;
}
