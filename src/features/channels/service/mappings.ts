import type { SaveMappingData } from '../model';
import type { ChannelCatalog, Http } from '../providers/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import { ratePlan, roomType } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { mappingProblems } from '../model';
import { channelProviderFor } from '../providers';
import { ChannelError } from '../providers/types';
import { channelConnection, channelMapping } from '../schema';
import { resyncConnection } from './ari';
import { ownConnection, storedKey } from './connections';
import { ensureWebhook } from './webhooks';
import 'server-only';

// Room type and rate plan mapping (Unit 9.2, ADR-030). The partner's catalogue is read on demand and kept
// on the connection; mappings point at its codes. A code that leaves the catalogue keeps its mapping,
// shown as broken, until someone maps it again or the partner brings it back.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;

const scoped = (table: typeof roomType | typeof ratePlan, scope: Scope) => and(eq(table.orgId, scope.orgId), eq(table.propertyId, scope.propertyId));

/** Everything the mapping sheet needs for one connection. */
export async function mappingView(tx: DbExecutor, scope: Scope, connectionId: string) {
  const [connection] = await tx
    .select({ catalog: channelConnection.catalog, catalogFetchedAt: channelConnection.catalogFetchedAt })
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), eq(channelConnection.id, connectionId)));
  const rows = await tx
    .select({
      channelRoomCode: channelMapping.channelRoomCode,
      channelRateCode: channelMapping.channelRateCode,
      roomTypeId: channelMapping.roomTypeId,
      ratePlanId: channelMapping.ratePlanId,
      occupancy: channelMapping.occupancy,
      markupBps: channelMapping.markupBps,
      active: channelMapping.active,
    })
    .from(channelMapping)
    .where(and(eq(channelMapping.orgId, scope.orgId), eq(channelMapping.connectionId, connectionId)));
  const catalog = connection?.catalog ?? null;
  const rooms = rows.filter(row => row.channelRateCode === null);
  const rates = rows.filter(row => row.channelRateCode !== null);
  const roomCodes = new Set(catalog?.rooms.map(room => room.code));
  const rateCodes = new Set(catalog?.rates.map(rate => rate.code));
  return {
    catalog,
    catalogFetchedAt: connection?.catalogFetchedAt?.toISOString() ?? null,
    rooms: rooms.map(row => ({ channelRoomCode: row.channelRoomCode, roomTypeId: row.roomTypeId, broken: catalog !== null && !roomCodes.has(row.channelRoomCode) })),
    rates: rates.map(row => ({ channelRoomCode: row.channelRoomCode, channelRateCode: row.channelRateCode!, ratePlanId: row.ratePlanId!, occupancy: row.occupancy!, markupBps: row.markupBps, active: row.active, broken: catalog !== null && !rateCodes.has(row.channelRateCode!) })),
  };
}

/** The property's room types and rate plans, as choices for the mapping sheet. */
export async function mappingChoices(tx: DbExecutor, scope: Scope) {
  const roomTypes = await tx
    .select({ id: roomType.id, code: roomType.code, name: roomType.name, baseOccupancy: roomType.baseOccupancy, maxOccupancy: roomType.maxOccupancy, isActive: roomType.isActive })
    .from(roomType)
    .where(scoped(roomType, scope))
    .orderBy(asc(roomType.sort), asc(roomType.code));
  const plans = await tx
    .select({ id: ratePlan.id, code: ratePlan.code, name: ratePlan.name, parentId: ratePlan.parentId, isActive: ratePlan.isActive })
    .from(ratePlan)
    .where(scoped(ratePlan, scope))
    .orderBy(asc(ratePlan.sort), asc(ratePlan.code));
  return { roomTypes, plans };
}

/** Reads the partner's rooms and rates again and keeps them on the connection. */
export async function refreshCatalog(ctx: TenantContext, tx: DbExecutor, connectionId: string, audit: Audit, http?: Http) {
  const row = await ownConnection(tx, ctx, connectionId);
  const apiKey = row.provider === 'fake' ? 'fake' : await storedKey(tx, ctx, row.provider);
  if (!apiKey) {
    throw new DomainError('CONFLICT', 'No API key is saved for this connection.', { fieldErrors: { catalog: ['no_key'] } });
  }
  let catalog: ChannelCatalog;
  try {
    catalog = await channelProviderFor(row.provider).listCatalog({ apiKey, testMode: row.testMode, partnerPropertyId: row.partnerPropertyId }, http);
  } catch (error) {
    if (error instanceof ChannelError) {
      throw new DomainError('CONFLICT', error.message, { fieldErrors: { catalog: [error.reason] } });
    }
    throw error;
  }
  const now = new Date();
  await tx.update(channelConnection).set({ catalog, catalogFetchedAt: now, updatedAt: now }).where(eq(channelConnection.id, row.id));
  await audit({ action: 'channel.refresh_catalog', entityType: 'channel_connection', entityId: row.id, after: { rooms: catalog.rooms.length, rates: catalog.rates.length } });
  return { rooms: catalog.rooms.length, rates: catalog.rates.length, fetchedAt: now.toISOString() };
}

/** Mapped, sellable rate rows: active, with a plan, and still in the partner's catalogue. */
function sellableRates(catalog: ChannelCatalog | null, rates: { channelRateCode: string | null; active: boolean }[]) {
  const codes = new Set(catalog?.rates.map(rate => rate.code));
  return rates.filter(rate => rate.channelRateCode !== null && rate.active && codes.has(rate.channelRateCode)).length;
}

/**
 * Saves a connection's mapping: every channel room and rate in the current catalogue, mapped or not.
 * Rows for codes that left the catalogue are kept as they are (broken). An active connection must keep
 * at least one sellable rate.
 */
export async function saveMapping(ctx: TenantContext, tx: DbExecutor, input: SaveMappingData, audit: Audit) {
  const row = await ownConnection(tx, ctx, input.connectionId);
  if (!row.catalog) {
    throw new DomainError('CONFLICT', 'Read the channel\'s rooms and rates first.', { fieldErrors: { catalog: ['no_catalog'] } });
  }
  const catalog = row.catalog;
  const { roomTypes, plans } = await mappingChoices(tx, ctx);
  const problems = mappingProblems(input, { catalog, currency: ctx.currency, roomTypes, plans });
  if (Object.keys(problems).length > 0) {
    throw new DomainError('VALIDATION_ERROR', 'Some mappings can\'t be saved.', { fieldErrors: problems });
  }

  const roomOf = new Map(catalog.rates.map(rate => [rate.code, rate.roomCode]));
  const typeOf = new Map(input.rooms.filter(room => room.roomTypeId).map(room => [room.channelRoomCode, room.roomTypeId!]));
  const mappedRates = input.rates.filter(rate => rate.ratePlanId !== null);
  if ((row.status === 'active' || row.status === 'error') && sellableRates(catalog, mappedRates.map(rate => ({ channelRateCode: rate.channelRateCode, active: rate.active }))) === 0) {
    throw new DomainError('CONFLICT', 'A syncing connection needs at least one mapped rate. Pause it first.', { fieldErrors: { rates: ['needs_mapping'] } });
  }

  const before = await mappingView(tx, ctx, row.id);
  // Replace the rows of codes in the catalogue; keep the broken ones
  const roomCodes = catalog.rooms.map(room => room.code);
  const rateCodes = catalog.rates.map(rate => rate.code);
  const current = [
    ...(roomCodes.length ? [and(isNull(channelMapping.channelRateCode), inArray(channelMapping.channelRoomCode, roomCodes))] : []),
    ...(rateCodes.length ? [inArray(channelMapping.channelRateCode, rateCodes)] : []),
  ];
  const ofConnection = and(eq(channelMapping.orgId, ctx.orgId), eq(channelMapping.connectionId, row.id));
  if (current.length) {
    await tx.delete(channelMapping).where(and(ofConnection, or(...current)));
  }
  // What is left are broken rows. One may hold a room type that is mapped again now: the new mapping wins.
  const reused = [...typeOf.values()];
  if (reused.length) {
    await tx.delete(channelMapping).where(and(ofConnection, isNull(channelMapping.channelRateCode), inArray(channelMapping.roomTypeId, reused)));
  }
  const base = { orgId: ctx.orgId, propertyId: ctx.propertyId, connectionId: row.id, updatedBy: ctx.userId };
  const values = [
    ...[...typeOf].map(([channelRoomCode, roomTypeId]) => ({ ...base, channelRoomCode, roomTypeId })),
    ...mappedRates.map(rate => ({
      ...base,
      channelRoomCode: roomOf.get(rate.channelRateCode)!,
      channelRateCode: rate.channelRateCode,
      roomTypeId: typeOf.get(roomOf.get(rate.channelRateCode)!)!,
      ratePlanId: rate.ratePlanId,
      occupancy: rate.occupancy,
      markupBps: rate.markupBps,
      active: rate.active,
    })),
  ];
  if (values.length) {
    await tx.insert(channelMapping).values(values);
  }
  await tx.update(channelConnection).set({ updatedAt: new Date() }).where(eq(channelConnection.id, row.id));

  const summary = (view: { rooms: unknown[]; rates: { channelRateCode: string; ratePlanId: string; occupancy: number; markupBps: number; active: boolean }[] }) => ({
    rooms: view.rooms.length,
    rates: view.rates.map(rate => ({ code: rate.channelRateCode, plan: rate.ratePlanId, occupancy: rate.occupancy, markupBps: rate.markupBps, active: rate.active })),
  });
  const after = await mappingView(tx, ctx, row.id);
  // A syncing connection sends its new mapping in full (Unit 9.3)
  if (row.status === 'active' || row.status === 'error') {
    await resyncConnection(tx, ctx, row.id);
  }
  await audit({ action: 'channel.save_mapping', entityType: 'channel_connection', entityId: row.id, before: summary(before), after: summary(after) });
  return { rooms: after.rooms.length, rates: after.rates.length, sellable: sellableRates(catalog, after.rates) };
}

/**
 * Starts or pauses syncing. Starting needs a working connection (not `error`: check it first) and at least
 * one sellable mapped rate, and pushes the whole window; pausing pushes every rate closed.
 */
export async function setChannelStatus(ctx: TenantContext, tx: DbExecutor, input: { connectionId: string; status: 'active' | 'paused' }, audit: Audit, appUrl?: string) {
  const row = await ownConnection(tx, ctx, input.connectionId);
  if (input.status === 'active') {
    if (row.status === 'error') {
      throw new DomainError('CONFLICT', 'Check the connection before starting it again.', { fieldErrors: { status: ['check_first'] } });
    }
    const rates = await tx
      .select({ channelRateCode: channelMapping.channelRateCode, active: channelMapping.active })
      .from(channelMapping)
      .where(and(eq(channelMapping.orgId, ctx.orgId), eq(channelMapping.connectionId, row.id)));
    if (sellableRates(row.catalog, rates) === 0) {
      throw new DomainError('CONFLICT', 'Map at least one room type with a rate plan first.', { fieldErrors: { status: ['needs_mapping'] } });
    }
  } else if (row.status !== 'active' && row.status !== 'error') {
    throw new DomainError('CONFLICT', 'Only a syncing connection can be paused.', { fieldErrors: { status: ['not_active'] } });
  }
  if (row.status !== input.status) {
    await tx.update(channelConnection).set({ status: input.status, updatedAt: new Date() }).where(eq(channelConnection.id, row.id));
    // Starting sends everything; pausing sends every rate closed (Unit 9.3)
    await resyncConnection(tx, ctx, row.id);
  }
  // Starting also asks the partner to announce bookings (Unit 9.4); the poll covers it until then
  const hook = input.status === 'active' ? await ensureWebhook(tx, ctx, row, appUrl) : null;
  await audit({ action: 'channel.set_status', entityType: 'channel_connection', entityId: row.id, before: { status: row.status }, after: { status: input.status, ...hook } });
  return { id: row.id, status: input.status };
}

/** `channel.resync`: sends the whole push window again now, to repair a channel that lost or garbled data. */
export async function resyncChannel(ctx: TenantContext, tx: DbExecutor, connectionId: string, audit: Audit) {
  const row = await ownConnection(tx, ctx, connectionId);
  if (row.status !== 'active' && row.status !== 'paused' && row.status !== 'error') {
    throw new DomainError('CONFLICT', 'Start syncing first.', { fieldErrors: { status: ['not_syncing'] } });
  }
  const marked = await resyncConnection(tx, ctx, row.id);
  await audit({ action: 'channel.resync', entityType: 'channel_connection', entityId: row.id, after: marked });
  return { id: row.id, ...marked };
}
