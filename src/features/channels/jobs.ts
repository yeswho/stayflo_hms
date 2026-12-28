import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { emit } from '@/server/outbox';
import { captureChange, pruneSyncLogs, pushConnection, requestPush, resyncConnection, staleConnections, syncingConnections } from './service/ari';
import { ackBookings, applyNext, pullBookings, receivingConnections } from './service/bookings';
import { channelAlerts } from './service/health';
import 'server-only';

// Background jobs of the channels feature (Units 9.3–9.4; registered in src/workers/registry.ts). All are
// idempotent: marking dirty is an upsert, a push sends current values and deletes what it sent.

/** A nightly resync per connection is spread this far apart, so partners aren't hit all at once. */
const RESYNC_SPACING_MS = 5_000;

/** `ari.changed` (tenant): marks the change dirty for the property's syncing connections and queues pushes. */
export const ariChanged: JobHandler<TopicPayload<'ari.changed'>> = async ({ tx, orgId, payload }) => {
  const { propertyId, ...change } = payload;
  return captureChange(tx, { orgId: orgId!, propertyId }, change);
};

/** `channel.push` (tenant): sends one connection's dirty ARI. */
export const channelPush: JobHandler<TopicPayload<'channel.push'>> = async ({ tx, orgId, payload }) =>
  pushConnection(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.connectionId);

/** `channel.resync` (tenant): the whole push window again, for a connection. */
export const channelResync: JobHandler<TopicPayload<'channel.resync'>> = async ({ tx, orgId, payload }) =>
  resyncConnection(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.connectionId);

/** A change waiting this long gets a push from the sweep, whatever happened to its own. */
const STALE_SECONDS = 30;

/** `channel.sweep` (platform, every minute): a push for each connection with changes waiting too long. */
export const channelSweep: JobHandler<TopicPayload<'channel.sweep'>> = async ({ tx }) => {
  const stale = await staleConnections(tx, STALE_SECONDS);
  for (const connection of stale) {
    await requestPush(tx, { orgId: connection.orgId, propertyId: connection.propertyId }, connection.id, { orgId: connection.orgId });
  }
  return { connections: stale.length };
};

/**
 * `channel.resync_all` (platform, nightly): one `channel.resync` per syncing connection, each under its
 * own org and a few seconds apart; then prunes sync logs older than 30 days.
 */
export const channelResyncAll: JobHandler<TopicPayload<'channel.resync_all'>> = async ({ tx }) => {
  const connections = await syncingConnections(tx);
  const day = new Date().toISOString().slice(0, 10);
  for (const [i, connection] of connections.entries()) {
    await emit(tx, 'channel.resync', { propertyId: connection.propertyId, connectionId: connection.id }, { orgId: connection.orgId, dedupeKey: `${connection.id}:${day}`, delayMs: i * RESYNC_SPACING_MS });
  }
  return { connections: connections.length, pruned: await pruneSyncLogs(tx) };
};

/** `channel.pull` (tenant): stores a connection's new OTA booking revisions (Unit 9.4). */
export const channelPull: JobHandler<TopicPayload<'channel.pull'>> = async ({ tx, orgId, payload }) =>
  pullBookings(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.connectionId);

/** `channel.ack` (tenant): acknowledges the stored revisions to the partner (Unit 9.4). */
export const channelAck: JobHandler<TopicPayload<'channel.ack'>> = async ({ tx, orgId, payload }) =>
  ackBookings(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.connectionId);

/** `channel.apply` (tenant): applies the oldest received revision (Unit 9.4). */
export const channelApply: JobHandler<TopicPayload<'channel.apply'>> = async ({ tx, orgId, payload }) =>
  applyNext(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload.connectionId);

/** A pull per connection at most this often from the poll, so a burst of webhooks makes one read. */
const PULL_BUCKET_MS = 60_000;

/** `channel.pull_all` (platform, every two minutes): a pull per receiving connection, for lost webhooks. */
export const channelPullAll: JobHandler<TopicPayload<'channel.pull_all'>> = async ({ tx }) => {
  const connections = await receivingConnections(tx);
  const bucket = Math.floor(Date.now() / PULL_BUCKET_MS);
  for (const connection of connections) {
    await emit(tx, 'channel.pull', { propertyId: connection.propertyId, connectionId: connection.id }, { orgId: connection.orgId, dedupeKey: `${connection.id}:poll:${bucket}` });
  }
  return { connections: connections.length };
};

/**
 * `channel.alerts` (platform, every 5 minutes): one `notification` per connection failing past 15 minutes
 * and per OTA booking waiting past 30, to the property's general managers. The dedupe key names the alert
 * (a connection's failure by when it started), so each is sent once however often the job runs.
 */
export const channelAlertsJob: JobHandler<TopicPayload<'channel.alerts'>> = async ({ tx }) => {
  const { failing, waiting } = await channelAlerts(tx, new Date());
  for (const alert of failing) {
    await emit(tx, 'notification', {
      propertyId: alert.propertyId,
      kind: 'channel_failing',
      audience: 'general_manager',
      refId: alert.connectionId,
      since: alert.since,
      detail: { provider: alert.provider, lastError: alert.lastError },
    }, { orgId: alert.orgId, dedupeKey: `channel_failing:${alert.connectionId}:${alert.since}` });
  }
  for (const alert of waiting) {
    await emit(tx, 'notification', {
      propertyId: alert.propertyId,
      kind: 'channel_booking_waiting',
      audience: 'general_manager',
      refId: alert.id,
      since: alert.since,
      detail: { ota: alert.otaName, code: alert.otaCode, reason: alert.reason },
    }, { orgId: alert.orgId, dedupeKey: `channel_booking_waiting:${alert.id}` });
  }
  return { failing: failing.length, waiting: waiting.length };
};
