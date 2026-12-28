import type { DbExecutor } from '@/server/db';
import { and, asc, desc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import { organization, property } from '@/models/Schema';
import { channelBooking, channelConnection, channelSyncLog } from '../schema';
import 'server-only';

// Channel health (Unit 9.5): each connection's sync log, and the alerts a general manager and the
// platform team see. Alerts are computed, not stored: a connection failing for 15 minutes, or an OTA
// booking waiting for staff for 30. The `channel.alerts` job turns each into one notification.

type Scope = { orgId: string; propertyId: string };

/** A connection must have been failing this long before it alerts: a short outage retries by itself. */
const ERROR_ALERT_MS = 15 * 60 * 1000;
/** An OTA booking must have been waiting this long: staff usually resolve one within minutes. */
const ATTENTION_ALERT_MS = 30 * 60 * 1000;

const LOG_ROWS = 50;

/** The latest pushes of each connection, newest first, for the sync log sheet. */
export async function syncLogs(tx: DbExecutor, scope: Scope, connectionIds: string[]) {
  if (connectionIds.length === 0) {
    return {};
  }
  const rows = await tx
    .select({
      id: channelSyncLog.id,
      connectionId: channelSyncLog.connectionId,
      startedAt: channelSyncLog.startedAt,
      durationMs: channelSyncLog.durationMs,
      dirtyRows: channelSyncLog.dirtyRows,
      items: channelSyncLog.items,
      rejected: channelSyncLog.rejected,
      rejections: channelSyncLog.rejections,
      error: channelSyncLog.error,
    })
    .from(channelSyncLog)
    .where(and(eq(channelSyncLog.orgId, scope.orgId), eq(channelSyncLog.propertyId, scope.propertyId), inArray(channelSyncLog.connectionId, connectionIds)))
    .orderBy(desc(channelSyncLog.startedAt))
    .limit(LOG_ROWS * connectionIds.length);
  const byConnection: Record<string, SyncLogRow[]> = {};
  for (const { connectionId, startedAt, ...row } of rows) {
    const list = (byConnection[connectionId] ??= []);
    if (list.length < LOG_ROWS) {
      list.push({ ...row, startedAt: startedAt.toISOString() });
    }
  }
  return byConnection;
}

export type SyncLogRow = {
  id: string;
  startedAt: string;
  durationMs: number;
  dirtyRows: number;
  items: number;
  rejected: number;
  rejections: { code: string; date: string; reason: string }[];
  error: string | null;
};

export type ChannelAlerts = {
  failing: { orgId: string; orgName: string; propertyId: string; propertyName: string; propertySlug: string; connectionId: string; provider: string; lastError: string | null; since: string }[];
  waiting: { orgId: string; orgName: string; propertyId: string; propertyName: string; propertySlug: string; id: string; otaName: string | null; otaCode: string | null; guestName: string | null; reason: string | null; since: string }[];
};

/**
 * What is past its alert threshold at `now`: for one property (the GM's banner, under its tenant), or
 * every tenant (the platform job and /admin, in a system transaction).
 */
export async function channelAlerts(tx: DbExecutor, now: Date, scope?: Scope): Promise<ChannelAlerts> {
  const failedBefore = new Date(now.getTime() - ERROR_ALERT_MS);
  const waitingBefore = new Date(now.getTime() - ATTENTION_ALERT_MS);
  const place = {
    orgId: property.orgId,
    orgName: organization.name,
    propertyId: property.id,
    propertyName: property.name,
    propertySlug: property.slug,
  };
  const failing = await tx
    .select({ ...place, connectionId: channelConnection.id, provider: channelConnection.provider, lastError: channelConnection.lastError, since: channelConnection.errorSince })
    .from(channelConnection)
    .innerJoin(property, eq(property.id, channelConnection.propertyId))
    .innerJoin(organization, eq(organization.id, channelConnection.orgId))
    .where(and(
      eq(channelConnection.status, 'error'),
      isNotNull(channelConnection.errorSince),
      lte(channelConnection.errorSince, failedBefore),
      scope && eq(channelConnection.orgId, scope.orgId),
      scope && eq(channelConnection.propertyId, scope.propertyId),
    ))
    .orderBy(asc(channelConnection.errorSince));
  const waiting = await tx
    .select({ ...place, id: channelBooking.id, otaName: channelBooking.otaName, otaCode: channelBooking.otaCode, guestName: channelBooking.guestName, reason: channelBooking.reason, since: channelBooking.createdAt })
    .from(channelBooking)
    .innerJoin(property, eq(property.id, channelBooking.propertyId))
    .innerJoin(organization, eq(organization.id, channelBooking.orgId))
    .where(and(
      eq(channelBooking.status, 'needs_attention'),
      lte(channelBooking.createdAt, waitingBefore),
      scope && eq(channelBooking.orgId, scope.orgId),
      scope && eq(channelBooking.propertyId, scope.propertyId),
    ))
    .orderBy(asc(channelBooking.createdAt));
  return {
    failing: failing.map(row => ({ ...row, since: row.since!.toISOString() })),
    waiting: waiting.map(row => ({ ...row, since: row.since.toISOString() })),
  };
}
