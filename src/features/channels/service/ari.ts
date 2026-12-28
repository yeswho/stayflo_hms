import type { AriAvailability, AriBatch, AriRestriction, ChannelErrorReason, Http } from '../providers/types';
import type { DbExecutor } from '@/server/db';
import { and, asc, count, eq, inArray, lt, sql } from 'drizzle-orm';
import { horizonEnd } from '@/features/inventory';
import { ariGrid } from '@/features/rates';
import { property, ratePlan } from '@/models/Schema';
import { emit } from '@/server/outbox';
import { addDays } from '@/utils/BusinessDate';
import { channelPrice } from '../model';
import { channelProviderFor } from '../providers';
import { ChannelError } from '../providers/types';
import { channelAriDirty, channelConnection, channelMapping, channelSyncLog } from '../schema';
import { storedKey } from './connections';
import 'server-only';

// ARI push (Unit 9.3, ARCHITECTURE §7.5). Changes mark (connection, room type, plan, night) rows dirty;
// a debounced push per connection recomputes those nights from the database and sends them in one batch.
// Values are never taken from an event, so a late or repeated event can't send a stale number.

type Scope = { orgId: string; propertyId: string };

/** Nights pushed ahead of the business date (Channex certifies 365–500); capped by the inventory horizon. */
const PUSH_DAYS = 365;
/** A push waits this long after the first change, coalescing the rest: ≤ 6 pushes a minute, under Channex's 10. */
export const PUSH_DEBOUNCE_MS = 10_000;
/** Dirty rows one push takes; the rest go in the next push. */
const MAX_ROWS = 20_000;
/** Refusals kept on a sync log row. */
const MAX_REJECTIONS = 20;
/** Connections whose changes are pushed. A paused one is pushed closed, once, when it is paused. */
const SYNCING = ['active', 'error'] as const;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

async function propertyFacts(tx: DbExecutor, scope: Scope) {
  const [row] = await tx
    .select({ businessDate: property.currentBusinessDate, currency: property.currency })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  if (!row) {
    throw new Error(`Property ${scope.propertyId} not found`);
  }
  const last = addDays(row.businessDate, PUSH_DAYS - 1);
  const end = horizonEnd(row.businessDate);
  return { ...row, from: row.businessDate, to: last < end ? last : end };
}

/** Queues a push for the connection, debounced: every change in one window shares one job. */
export async function requestPush(tx: DbExecutor, scope: Scope, connectionId: string, options: { orgId?: string } = {}) {
  const bucket = Math.floor(Date.now() / PUSH_DEBOUNCE_MS);
  await emit(tx, 'channel.push', { propertyId: scope.propertyId, connectionId }, { dedupeKey: `${connectionId}:${bucket}`, delayMs: PUSH_DEBOUNCE_MS, ...options });
}

type Change = { roomTypeId?: string; ratePlanId?: string; from: string; to: string; availabilityOnly?: boolean };

/**
 * Marks what a change touches as dirty for one connection, within the push window: the availability of
 * mapped room types, and the rates of mapped (room type, plan) pairs. A change to a plan also dirties the
 * plans derived from it. Returns how many rows were marked.
 */
async function markDirty(tx: DbExecutor, scope: Scope, connectionId: string, change: Change, window: { from: string; to: string }) {
  const from = change.from > window.from ? change.from : window.from;
  const to = change.to < window.to ? change.to : window.to;
  if (from > to) {
    return 0;
  }
  const mapped = await tx
    .selectDistinct({ roomTypeId: channelMapping.roomTypeId, ratePlanId: channelMapping.ratePlanId })
    .from(channelMapping)
    .where(and(eq(channelMapping.orgId, scope.orgId), eq(channelMapping.connectionId, connectionId)));
  const parents = new Map((await tx
    .select({ id: ratePlan.id, parentId: ratePlan.parentId })
    .from(ratePlan)
    .where(and(eq(ratePlan.orgId, scope.orgId), eq(ratePlan.propertyId, scope.propertyId)))).map(plan => [plan.id, plan.parentId]));
  const pairs = mapped.filter(pair =>
    (!change.roomTypeId || pair.roomTypeId === change.roomTypeId)
    && (pair.ratePlanId === null
      ? !change.ratePlanId
      : !change.availabilityOnly && (!change.ratePlanId || pair.ratePlanId === change.ratePlanId || parents.get(pair.ratePlanId) === change.ratePlanId)));
  if (pairs.length === 0) {
    return 0;
  }
  const types = sql.join(pairs.map(pair => sql`${pair.roomTypeId}::uuid`), sql`, `);
  const plans = sql.join(pairs.map(pair => (pair.ratePlanId ? sql`${pair.ratePlanId}::uuid` : sql`null::uuid`)), sql`, `);
  const result = await tx.execute(sql`
    with written as (
      insert into channel_ari_dirty (org_id, property_id, connection_id, room_type_id, rate_plan_id, stay_date)
      select ${scope.orgId}, ${scope.propertyId}::uuid, ${connectionId}::uuid, pair.type_id, pair.plan_id, night::date
      from unnest(array[${types}]::uuid[], array[${plans}]::uuid[]) as pair(type_id, plan_id)
      cross join generate_series(${from}::date, ${to}::date, interval '1 day') as night
      on conflict on constraint channel_ari_dirty_key do update set dirty_since = clock_timestamp()
      returning 1
    )
    select count(*)::int as n from written`);
  return rowsOf<{ n: number }>(result)[0]!.n;
}

/** `ari.changed`: marks the change dirty for every syncing connection of the property and queues their pushes. */
export async function captureChange(tx: DbExecutor, scope: Scope, change: Change) {
  const connections = await tx
    .select({ id: channelConnection.id })
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), inArray(channelConnection.status, [...SYNCING])));
  if (connections.length === 0) {
    return { connections: 0, marked: 0 };
  }
  const window = await propertyFacts(tx, scope);
  let marked = 0;
  for (const connection of connections) {
    const n = await markDirty(tx, scope, connection.id, change, window);
    marked += n;
    if (n > 0) {
      await requestPush(tx, scope, connection.id);
    }
  }
  return { connections: connections.length, marked };
}

/** Marks the connection's whole push window dirty and queues a push: start, pause, mapping, repair. */
export async function resyncConnection(tx: DbExecutor, scope: Scope, connectionId: string) {
  const window = await propertyFacts(tx, scope);
  const marked = await markDirty(tx, scope, connectionId, window, window);
  await requestPush(tx, scope, connectionId);
  return { marked, from: window.from, to: window.to };
}

/** Stops tracking a connection's unsent changes (on disconnect). */
export async function forgetDirty(tx: DbExecutor, scope: Scope, connectionId: string) {
  await tx.delete(channelAriDirty).where(and(eq(channelAriDirty.orgId, scope.orgId), eq(channelAriDirty.connectionId, connectionId)));
}

/** Night-by-night items merged into date ranges where consecutive nights carry the same values. */
function ranges<T extends { code: string; night: string; values: string }, R>(items: T[], build: (first: T, dateTo: string) => R): R[] {
  const sorted = [...items].sort((a, b) => a.code.localeCompare(b.code) || a.night.localeCompare(b.night));
  const out: R[] = [];
  let start: T | undefined;
  let last: T | undefined;
  for (const item of sorted) {
    if (start && last && item.code === start.code && item.values === start.values && item.night === addDays(last.night, 1)) {
      last = item;
      continue;
    }
    if (start && last) {
      out.push(build(start, last.night));
    }
    start = item;
    last = item;
  }
  if (start && last) {
    out.push(build(start, last.night));
  }
  return out;
}

type PushOutcome = { pushed: false; reason: string } | { pushed: true; dirtyRows: number; items: number; rejected: number };

/**
 * `channel.push`: sends a connection's dirty nights, one batch, with the values current now. Pushes are
 * serialized per connection by a row lock. Unreachable or throttling partners throw (the job retries,
 * the rows stay dirty); a refused key or property is recorded on the connection and the log, and the
 * rows stay dirty for when it is fixed. Items the partner refuses are logged and set the connection to
 * `error`; the next clean push sets it back.
 */
export async function pushConnection(tx: DbExecutor, scope: Scope, connectionId: string, http?: Http): Promise<PushOutcome> {
  const startedAt = new Date();
  const [connection] = await tx
    .select()
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), eq(channelConnection.id, connectionId)))
    .for('update');
  if (!connection || connection.status === 'draft' || connection.status === 'disconnected') {
    if (connection) {
      await forgetDirty(tx, scope, connectionId);
    }
    return { pushed: false, reason: connection ? connection.status : 'missing' };
  }
  const facts = await propertyFacts(tx, scope);
  // Nights now in the past can't be sold or sent
  await tx.delete(channelAriDirty).where(and(eq(channelAriDirty.orgId, scope.orgId), eq(channelAriDirty.connectionId, connectionId), lt(channelAriDirty.stayDate, facts.from)));
  const rows = await tx
    .select({ roomTypeId: channelAriDirty.roomTypeId, ratePlanId: channelAriDirty.ratePlanId, night: channelAriDirty.stayDate, since: sql<string>`${channelAriDirty.dirtySince}::text` })
    .from(channelAriDirty)
    .where(and(eq(channelAriDirty.orgId, scope.orgId), eq(channelAriDirty.connectionId, connectionId)))
    .orderBy(asc(channelAriDirty.stayDate))
    .limit(MAX_ROWS);
  if (rows.length === 0) {
    return { pushed: false, reason: 'nothing_dirty' };
  }

  const log = async (values: { dirtyRows: number; items: number; rejected?: number; rejections?: { code: string; date: string; reason: string }[]; error?: string }) => {
    await tx.insert(channelSyncLog).values({ orgId: scope.orgId, propertyId: scope.propertyId, connectionId, startedAt, durationMs: Date.now() - startedAt.getTime(), ...values });
  };
  const fail = async (reason: ChannelErrorReason | 'no_key') => {
    await log({ dirtyRows: rows.length, items: 0, error: reason });
    await tx.update(channelConnection).set({ status: connection.status === 'paused' ? 'paused' : 'error', lastError: reason, updatedAt: new Date() }).where(eq(channelConnection.id, connectionId));
    return { pushed: false as const, reason };
  };

  const apiKey = connection.provider === 'fake' ? 'fake' : await storedKey(tx, scope, connection.provider);
  if (!apiKey) {
    return fail('no_key');
  }

  const catalog = connection.catalog;
  const mappings = (await tx.select().from(channelMapping).where(and(eq(channelMapping.orgId, scope.orgId), eq(channelMapping.connectionId, connectionId))))
    // A code that left the partner's catalogue is never sent
    .filter(m => (m.channelRateCode === null ? catalog?.rooms.some(r => r.code === m.channelRoomCode) : catalog?.rates.some(r => r.code === m.channelRateCode)));
  const occupanciesOf = (rateCode: string, fallback: number) => {
    const offered = catalog?.rates.find(rate => rate.code === rateCode)?.occupancies ?? [];
    return offered.length > 0 ? offered : [fallback];
  };
  const grid = await ariGrid(tx, scope, {
    roomTypeIds: [...new Set(rows.map(row => row.roomTypeId))],
    ratePlanIds: [...new Set(rows.flatMap(row => (row.ratePlanId ? [row.ratePlanId] : [])))],
    from: rows[0]!.night,
    to: rows.at(-1)!.night,
  });
  const paused = connection.status === 'paused';

  const availability: { code: string; night: string; values: string; availability: number }[] = [];
  const restrictions: { code: string; night: string; values: string; item: Omit<AriRestriction, 'rateCode' | 'dateFrom' | 'dateTo'> }[] = [];
  for (const row of rows) {
    for (const m of mappings) {
      if (m.roomTypeId !== row.roomTypeId || m.ratePlanId !== row.ratePlanId) {
        continue;
      }
      if (m.channelRateCode === null) {
        const n = grid.available(row.roomTypeId, row.night);
        availability.push({ code: m.channelRoomCode, night: row.night, values: String(n), availability: n });
        continue;
      }
      const r = grid.restrictions(row.roomTypeId, m.ratePlanId!, row.night);
      const priced = occupanciesOf(m.channelRateCode, m.occupancy!).map(occupancy => ({ occupancy, base: grid.price(row.roomTypeId, m.ratePlanId!, row.night, occupancy) }));
      const closed = paused || !m.active || !grid.sellable(m.ratePlanId!) || priced.some(p => p.base === null);
      const item = {
        prices: closed ? [] : priced.map(p => ({ occupancy: p.occupancy, amountMinor: channelPrice(p.base!, m.markupBps) })),
        minLos: r.minLos,
        maxLos: r.maxLos,
        cta: r.cta,
        ctd: r.ctd,
        stopSell: closed || r.stopSell,
      };
      restrictions.push({ code: m.channelRateCode, night: row.night, values: JSON.stringify(item, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)), item });
    }
  }
  const batch: AriBatch = {
    currency: facts.currency,
    availability: ranges(availability, (first, dateTo): AriAvailability => ({ roomCode: first.code, dateFrom: first.night, dateTo, availability: first.availability })),
    restrictions: ranges(restrictions, (first, dateTo): AriRestriction => ({ rateCode: first.code, dateFrom: first.night, dateTo, ...first.item })),
  };
  const items = batch.availability.length + batch.restrictions.length;

  let rejected: { code: string; date: string; reason: string }[] = [];
  if (items > 0) {
    try {
      rejected = (await channelProviderFor(connection.provider).pushAri({ apiKey, testMode: connection.testMode, partnerPropertyId: connection.partnerPropertyId }, batch, http)).rejected;
    } catch (error) {
      if (error instanceof ChannelError && error.reason !== 'unavailable' && error.reason !== 'rate_limited') {
        return fail(error.reason);
      }
      throw error;
    }
  }

  // Sent: forget the rows, unless one was dirtied again meanwhile (its dirty_since moved on)
  await tx.execute(sql`
    delete from channel_ari_dirty d
    using jsonb_to_recordset(${JSON.stringify(rows.map(row => ({ t: row.roomTypeId, p: row.ratePlanId, n: row.night, s: row.since })))}::jsonb) as k(t uuid, p uuid, n date, s timestamptz)
    where d.org_id = ${scope.orgId} and d.connection_id = ${connectionId}::uuid
      and d.room_type_id = k.t and d.rate_plan_id is not distinct from k.p and d.stay_date = k.n and d.dirty_since = k.s`);
  await log({ dirtyRows: rows.length, items, rejected: Math.min(rejected.length, items), rejections: rejected.slice(0, MAX_REJECTIONS) });
  if (rejected.length > 0 && connection.status === 'active') {
    await tx.update(channelConnection).set({ status: 'error', lastError: 'rejected', updatedAt: new Date() }).where(eq(channelConnection.id, connectionId));
  } else if (rejected.length === 0 && connection.status === 'error' && connection.lastError === 'rejected') {
    await tx.update(channelConnection).set({ status: 'active', lastError: null, updatedAt: new Date() }).where(eq(channelConnection.id, connectionId));
  }

  const [left] = await tx.select({ n: count() }).from(channelAriDirty).where(and(eq(channelAriDirty.orgId, scope.orgId), eq(channelAriDirty.connectionId, connectionId)));
  if ((left?.n ?? 0) > 0) {
    await requestPush(tx, scope, connectionId);
  }
  return { pushed: true, dirtyRows: rows.length, items, rejected: rejected.length };
}

/** Connections with a change waiting longer than `seconds`, across tenants (platform job, system transaction). */
export function staleConnections(tx: DbExecutor, seconds: number) {
  return tx
    .selectDistinct({ orgId: channelAriDirty.orgId, propertyId: channelAriDirty.propertyId, id: channelAriDirty.connectionId })
    .from(channelAriDirty)
    .where(lt(channelAriDirty.dirtySince, sql`now() - make_interval(secs => ${seconds})`));
}

/** Syncing connections of every property, for the nightly resync (platform job, system transaction). */
export function syncingConnections(tx: DbExecutor) {
  return tx
    .select({ orgId: channelConnection.orgId, propertyId: channelConnection.propertyId, id: channelConnection.id })
    .from(channelConnection)
    .where(inArray(channelConnection.status, ['active', 'paused', 'error']))
    .orderBy(asc(channelConnection.createdAt));
}

/** Deletes sync logs older than 30 days (platform job). */
export async function pruneSyncLogs(tx: DbExecutor) {
  const old = await tx.delete(channelSyncLog).where(lt(channelSyncLog.startedAt, sql`now() - interval '30 days'`)).returning({ id: channelSyncLog.id });
  return old.length;
}
