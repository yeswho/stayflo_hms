import type { EquipmentItemData, EventStatus } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, ne, notInArray, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { peakUse } from '../equipmentUse';
import { equipmentItem, event, eventDay, eventSession, eventSessionEquipment } from '../schema';
import 'server-only';

// Shared event equipment (Unit 15.6, FR-28.6, ARCHITECTURE §7.20): items the property owns that move between
// venues, set up under Settings → Venues with `inventory.manage`, and booked by event sessions. Overlapping
// sessions that together book more than is owned warn while an event is open and are refused once it is
// confirmed: here, naming the events, and by the `event_equipment_owned` trigger when two confirms race.

type Audit = (entry: AuditEntry) => Promise<void>;

/** A session of the event being saved or confirmed, with what it books. */
export type SessionBooking = { day: number; index: number; date: string; startsAt: Date; endsAt: Date; equipment: { itemId: string; quantity: number }[] };
/** Too much of an item at once: where (the session and its line), how many are owned and booked, and by whom else. */
export type Shortfall = {
  day: number;
  index: number;
  line: number;
  date: string;
  itemId: string;
  item: string;
  itemNe: string | null;
  owned: number;
  booked: number;
  events: { eventNo: number; eventName: string; status: EventStatus }[];
};

/** Another event's booking of an item, in a session overlapping some time. */
type Booking = { itemId: string; startsAt: Date; endsAt: Date; quantity: number; held: boolean; eventNo: number; eventName: string; status: EventStatus };

async function checkName(tx: DbExecutor, ctx: TenantContext, name: string, id: string | null) {
  const [taken] = await tx
    .select({ id: equipmentItem.id })
    .from(equipmentItem)
    .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId), sql`lower(${equipmentItem.name}) = lower(${name})`));
  if (taken && taken.id !== id) {
    throw new DomainError('CONFLICT', 'Another item already has this name.', { fieldErrors: { name: ['taken'] } });
  }
}

async function lockItem(tx: DbExecutor, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(equipmentItem)
    .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId), eq(equipmentItem.id, id)))
    .for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This item does not exist at this property.', { fieldErrors: { id: ['not_found'] } });
  }
  return row;
}

export async function createEquipmentItem(ctx: TenantContext, tx: DbExecutor, input: EquipmentItemData, audit: Audit) {
  await checkName(tx, ctx, input.name, null);
  const [{ sort } = { sort: 0 }] = await tx
    .select({ sort: sql<number>`coalesce(max(${equipmentItem.sort}) + 1, 0)::int` })
    .from(equipmentItem)
    .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId)));
  const [row] = await tx.insert(equipmentItem).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, ...input, sort }).returning({ id: equipmentItem.id });
  await audit({ action: 'event.equipment.create', entityType: 'equipment_item', entityId: row!.id, after: input });
  return { id: row!.id };
}

/**
 * Renames an item or changes how many the property owns. Owning fewer is allowed (one broke): confirmed
 * events that now book more than is owned show it as a warning on their page.
 */
export async function updateEquipmentItem(ctx: TenantContext, tx: DbExecutor, input: EquipmentItemData & { id: string }, audit: Audit) {
  const before = await lockItem(tx, ctx, input.id);
  await checkName(tx, ctx, input.name, before.id);
  await tx.update(equipmentItem).set({ name: input.name, nameNe: input.nameNe, quantity: input.quantity }).where(eq(equipmentItem.id, before.id));
  await audit({ action: 'event.equipment.update', entityType: 'equipment_item', entityId: before.id, before: { name: before.name, nameNe: before.nameNe, quantity: before.quantity }, after: { name: input.name, nameNe: input.nameNe, quantity: input.quantity } });
  return { id: before.id };
}

/** Switches an item off (no longer offered to new bookings; existing ones keep it) or back on. */
export async function setEquipmentItemActive(ctx: TenantContext, tx: DbExecutor, input: { id: string; active: boolean }, audit: Audit) {
  const before = await lockItem(tx, ctx, input.id);
  if (before.isActive !== input.active) {
    await tx.update(equipmentItem).set({ isActive: input.active }).where(eq(equipmentItem.id, before.id));
  }
  await audit({ action: 'event.equipment.set_active', entityType: 'equipment_item', entityId: before.id, before: { isActive: before.isActive }, after: { isActive: input.active } });
  return { id: before.id, active: input.active };
}

/**
 * Checks the items the sessions book: each exists at the property and is active, unless the event already
 * books it (an item switched off since stays on its events). Returns the items by id.
 */
export async function equipmentOf(tx: DbExecutor, ctx: TenantContext, sessions: SessionBooking[], eventId: string | null) {
  const ids = [...new Set(sessions.flatMap(s => s.equipment.map(e => e.itemId)))];
  if (ids.length === 0) {
    return new Map<string, { name: string; nameNe: string | null; quantity: number }>();
  }
  const rows = await tx
    .select({ id: equipmentItem.id, name: equipmentItem.name, nameNe: equipmentItem.nameNe, quantity: equipmentItem.quantity, isActive: equipmentItem.isActive })
    .from(equipmentItem)
    .where(and(eq(equipmentItem.orgId, ctx.orgId), eq(equipmentItem.propertyId, ctx.propertyId), inArray(equipmentItem.id, ids)));
  const kept = eventId
    ? new Set((await tx
        .selectDistinct({ itemId: eventSessionEquipment.itemId })
        .from(eventSessionEquipment)
        .innerJoin(eventSession, eq(eventSession.id, eventSessionEquipment.sessionId))
        .where(and(eq(eventSessionEquipment.orgId, ctx.orgId), eq(eventSession.eventId, eventId)))).map(r => r.itemId))
    : new Set<string>();
  const items = new Map(rows.map(r => [r.id, r]));
  for (const s of sessions) {
    s.equipment.forEach((e, line) => {
      const item = items.get(e.itemId);
      const path = `days.${s.day}.sessions.${s.index}.equipment.${line}.itemId`;
      if (!item) {
        throw new DomainError('NOT_FOUND', 'This item does not exist at this property.', { fieldErrors: { [path]: ['not_found'] } });
      }
      if (!item.isActive && !kept.has(item.id)) {
        throw new DomainError('CONFLICT', 'This item is switched off.', { fieldErrors: { [path]: ['inactive'] } });
      }
    });
  }
  return new Map(rows.map(r => [r.id, { name: r.name, nameNe: r.nameNe, quantity: r.quantity }]));
}

/** Other events' bookings of these items in sessions overlapping the given ones; events that ended are left out. */
async function bookingsNear(tx: DbExecutor, ctx: TenantContext, eventId: string | null, sessions: SessionBooking[], itemIds: string[]): Promise<Booking[]> {
  if (itemIds.length === 0 || sessions.length === 0) {
    return [];
  }
  const from = new Date(Math.min(...sessions.map(s => s.startsAt.getTime())));
  const to = new Date(Math.max(...sessions.map(s => s.endsAt.getTime())));
  const rows = await tx
    .select({
      itemId: eventSessionEquipment.itemId,
      startsAt: eventSession.startsAt,
      endsAt: eventSession.endsAt,
      quantity: eventSessionEquipment.quantity,
      held: eventSession.blocksVenue,
      eventNo: event.eventNo,
      eventName: event.name,
      status: event.status,
    })
    .from(eventSessionEquipment)
    .innerJoin(eventSession, eq(eventSession.id, eventSessionEquipment.sessionId))
    .innerJoin(event, eq(event.id, eventSession.eventId))
    .where(and(
      eq(eventSessionEquipment.orgId, ctx.orgId),
      eq(eventSessionEquipment.propertyId, ctx.propertyId),
      inArray(eventSessionEquipment.itemId, itemIds),
      eventId ? ne(eventSession.eventId, eventId) : undefined,
      notInArray(event.status, ['cancelled', 'lost']),
      sql`${eventSession.during} && tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz, '[)')`,
    ));
  return rows;
}

/**
 * Where the sessions together with other events' book more of an item than is owned. `heldOnly`: count only
 * other confirmed events' sessions (what confirming is refused over); otherwise every open event's (warnings).
 */
export async function shortfallsOf(tx: DbExecutor, ctx: TenantContext, eventId: string | null, sessions: SessionBooking[], items: Map<string, { name: string; nameNe: string | null; quantity: number }>, heldOnly: boolean): Promise<Shortfall[]> {
  const others = (await bookingsNear(tx, ctx, eventId, sessions, [...items.keys()])).filter(b => !heldOnly || b.held);
  const found: Shortfall[] = [];
  for (const s of sessions) {
    s.equipment.forEach((e, line) => {
      const item = items.get(e.itemId)!;
      // This event's own sessions count too: two rooms at once may each want the projector
      const mine = sessions.filter(o => o !== s).flatMap(o => o.equipment.filter(x => x.itemId === e.itemId).map(x => ({ startsAt: o.startsAt, endsAt: o.endsAt, quantity: x.quantity })));
      const theirs = others.filter(b => b.itemId === e.itemId);
      const booked = peakUse({ startsAt: s.startsAt, endsAt: s.endsAt, quantity: e.quantity }, [...mine, ...theirs]);
      if (booked > item.quantity) {
        const events = new Map(theirs.filter(b => b.startsAt < s.endsAt && s.startsAt < b.endsAt).map(b => [b.eventNo, { eventNo: b.eventNo, eventName: b.eventName, status: b.status }]));
        found.push({ day: s.day, index: s.index, line, date: s.date, itemId: e.itemId, item: item.name, itemNe: item.nameNe, owned: item.quantity, booked, events: [...events.values()] });
      }
    });
  }
  return found;
}

/** Refuses the first shortfall, naming the item, how many are owned and a confirmed event that has them. */
export function refuseShort(shortfalls: Shortfall[]) {
  const first = shortfalls[0];
  if (!first) {
    return;
  }
  const other = first.events[0];
  throw new DomainError('CONFLICT', `Only ${first.owned} of ${first.item} at that time: confirmed events have the rest.`, {
    fieldErrors: {
      [`days.${first.day}.sessions.${first.index}.equipment.${first.line}.quantity`]: ['short', String(first.owned)],
      equipment: ['short'],
      item: [first.item],
      owned: [String(first.owned)],
      date: [first.date],
      ...(other && { eventNo: [String(other.eventNo)], eventName: [other.eventName] }),
    },
  });
}

/** The event's stored sessions with what they book, in the order they were saved (to check them as a whole). */
export async function storedBookings(tx: DbExecutor, ctx: TenantContext, eventId: string): Promise<SessionBooking[]> {
  const sessions = await tx
    .select({ id: eventSession.id, startsAt: eventSession.startsAt, endsAt: eventSession.endsAt, date: eventDay.date, sort: eventSession.sort })
    .from(eventSession)
    .innerJoin(eventDay, eq(eventDay.id, eventSession.eventDayId))
    .where(and(eq(eventSession.orgId, ctx.orgId), eq(eventSession.eventId, eventId)))
    .orderBy(eventDay.date, eventSession.sort);
  if (sessions.length === 0) {
    return [];
  }
  const lines = await tx
    .select({ sessionId: eventSessionEquipment.sessionId, itemId: eventSessionEquipment.itemId, quantity: eventSessionEquipment.quantity })
    .from(eventSessionEquipment)
    .where(and(eq(eventSessionEquipment.orgId, ctx.orgId), inArray(eventSessionEquipment.sessionId, sessions.map(s => s.id))))
    .orderBy(eventSessionEquipment.itemId);
  const days = [...new Set(sessions.map(s => s.date))];
  return sessions.map(s => ({
    day: days.indexOf(s.date),
    index: s.sort,
    date: s.date,
    startsAt: s.startsAt,
    endsAt: s.endsAt,
    equipment: lines.filter(l => l.sessionId === s.id).map(l => ({ itemId: l.itemId, quantity: l.quantity })),
  }));
}

/** The items of the stored sessions (any state), to name them in warnings. */
export async function itemsOf(tx: DbExecutor, ctx: TenantContext, sessions: SessionBooking[]) {
  const ids = [...new Set(sessions.flatMap(s => s.equipment.map(e => e.itemId)))];
  if (ids.length === 0) {
    return new Map<string, { name: string; nameNe: string | null; quantity: number }>();
  }
  const rows = await tx
    .select({ id: equipmentItem.id, name: equipmentItem.name, nameNe: equipmentItem.nameNe, quantity: equipmentItem.quantity })
    .from(equipmentItem)
    .where(and(eq(equipmentItem.orgId, ctx.orgId), inArray(equipmentItem.id, ids)));
  return new Map(rows.map(r => [r.id, { name: r.name, nameNe: r.nameNe, quantity: r.quantity }]));
}

/** Writes the sessions' bookings after the sessions themselves, in item order (the trigger locks each item). */
export async function writeBookings(tx: DbExecutor, ctx: TenantContext, sessionIds: string[], sessions: SessionBooking[]) {
  const rows = sessions.flatMap((s, i) => s.equipment.map(e => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, sessionId: sessionIds[i]!, itemId: e.itemId, quantity: e.quantity })));
  rows.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
  if (rows.length > 0) {
    await tx.insert(eventSessionEquipment).values(rows);
  }
}
