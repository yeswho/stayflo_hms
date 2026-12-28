import type { ConnectChannelData } from '../model';
import type { ChannelConfig, ChannelErrorReason, Http, PartnerProperty } from '../providers/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, count, desc, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { propertySecret } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { channelProviderFor } from '../providers';
import { ChannelError } from '../providers/types';
import { channelAriDirty, channelBooking, channelConnection, channelSyncLog } from '../schema';
import { forgetDirty, requestPush } from './ari';
import { forgetWebhook } from './webhooks';
import 'server-only';

const DAY_MS = 24 * 60 * 60 * 1000;

// A property's connection to the channel-manager partner (Unit 9.1, ADR-030). The API key is a
// `property_secret`, encrypted and bound to the property; it is never returned or audited. Saving checks
// the key and the partner property against the partner first, so a connection that is saved works.
// The partner is called inside the action's transaction, like the payment gateways: a short read with a
// 15 s timeout. Syncing traffic (9.3–9.4) runs in the worker.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;
type Provider = ConnectChannelData['provider'];

const secretName = (provider: Provider) => `${provider}.credentials`;
const secretContext = (scope: Scope, provider: Provider) => `${scope.propertyId}/${secretName(provider)}`;

/** Which field a partner refusal belongs to, for the form. */
const FIELD_OF: Record<ChannelErrorReason, 'apiKey' | 'partnerPropertyId' | 'provider'> = {
  unauthorized: 'apiKey',
  not_found: 'partnerPropertyId',
  rejected: 'partnerPropertyId',
  rate_limited: 'provider',
  unavailable: 'provider',
};

async function liveConnection(tx: DbExecutor, scope: Scope, provider: Provider) {
  const [row] = await tx
    .select()
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), eq(channelConnection.provider, provider), ne(channelConnection.status, 'disconnected')));
  return row;
}

export async function storedKey(tx: DbExecutor, scope: Scope, provider: Provider): Promise<string | null> {
  const [secret] = await tx
    .select({ ciphertext: propertySecret.ciphertext, keyVersion: propertySecret.keyVersion })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, secretName(provider))));
  if (!secret) {
    return null;
  }
  const keyring = loadKeyring();
  if (!keyring) {
    throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { apiKey: ['no_encryption'] } });
  }
  return decryptSecret(keyring, secretContext(scope, provider), secret);
}

/** The property's channel connections for Settings → Channels, newest first. Never the key. */
export async function listConnections(tx: DbExecutor, scope: Scope) {
  const rows = await tx
    .select({
      id: channelConnection.id,
      provider: channelConnection.provider,
      status: channelConnection.status,
      testMode: channelConnection.testMode,
      partnerPropertyId: channelConnection.partnerPropertyId,
      partnerPropertyName: channelConnection.partnerPropertyName,
      lastCheckedAt: channelConnection.lastCheckedAt,
      lastOkAt: channelConnection.lastOkAt,
      lastError: channelConnection.lastError,
      errorSince: channelConnection.errorSince,
      bookingsPulledAt: channelConnection.bookingsPulledAt,
      createdAt: channelConnection.createdAt,
    })
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, scope.orgId), eq(channelConnection.propertyId, scope.propertyId), ne(channelConnection.status, 'disconnected')))
    .orderBy(desc(channelConnection.createdAt));
  const keys = await tx
    .select({ name: propertySecret.name, updatedAt: propertySecret.updatedAt })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId)));
  const ids = rows.map(row => row.id);
  // The latest push of each connection, and what is still waiting to be sent (Unit 9.3)
  const syncs = ids.length === 0
    ? []
    : await tx
        .selectDistinctOn([channelSyncLog.connectionId], {
          connectionId: channelSyncLog.connectionId,
          startedAt: channelSyncLog.startedAt,
          items: channelSyncLog.items,
          rejected: channelSyncLog.rejected,
          rejections: channelSyncLog.rejections,
          error: channelSyncLog.error,
        })
        .from(channelSyncLog)
        .where(and(eq(channelSyncLog.orgId, scope.orgId), inArray(channelSyncLog.connectionId, ids)))
        .orderBy(channelSyncLog.connectionId, desc(channelSyncLog.startedAt));
  const waiting = ids.length === 0
    ? []
    : await tx
        .select({ connectionId: channelAriDirty.connectionId, n: count() })
        .from(channelAriDirty)
        .where(and(eq(channelAriDirty.orgId, scope.orgId), inArray(channelAriDirty.connectionId, ids)))
        .groupBy(channelAriDirty.connectionId);
  // Health (Unit 9.5): the last push that went through, refusals in the last day, bookings waiting for staff
  const dayAgo = new Date(Date.now() - DAY_MS);
  const pushedOk = ids.length === 0
    ? []
    : await tx
        .select({ connectionId: channelSyncLog.connectionId, at: sql<Date>`max(${channelSyncLog.startedAt})`.mapWith(channelSyncLog.startedAt) })
        .from(channelSyncLog)
        .where(and(eq(channelSyncLog.orgId, scope.orgId), inArray(channelSyncLog.connectionId, ids), isNull(channelSyncLog.error)))
        .groupBy(channelSyncLog.connectionId);
  const refused = ids.length === 0
    ? []
    : await tx
        .select({ connectionId: channelSyncLog.connectionId, rejected: sql<number>`coalesce(sum(${channelSyncLog.rejected}), 0)`.mapWith(Number), failed: sql<number>`count(*) filter (where ${channelSyncLog.error} is not null)`.mapWith(Number) })
        .from(channelSyncLog)
        .where(and(eq(channelSyncLog.orgId, scope.orgId), inArray(channelSyncLog.connectionId, ids), gte(channelSyncLog.startedAt, dayAgo)))
        .groupBy(channelSyncLog.connectionId);
  const attention = ids.length === 0
    ? []
    : await tx
        .select({ connectionId: channelBooking.connectionId, n: count() })
        .from(channelBooking)
        .where(and(eq(channelBooking.orgId, scope.orgId), inArray(channelBooking.connectionId, ids), eq(channelBooking.status, 'needs_attention')))
        .groupBy(channelBooking.connectionId);
  return rows.map(({ errorSince, bookingsPulledAt, ...row }) => ({
    ...row,
    health: {
      lastPushOkAt: pushedOk.find(p => p.connectionId === row.id)?.at?.toISOString() ?? null,
      lastPullAt: bookingsPulledAt?.toISOString() ?? null,
      /** Items refused and pushes that failed in the last 24 hours. */
      rejectedDay: refused.find(r => r.connectionId === row.id)?.rejected ?? 0,
      failedDay: refused.find(r => r.connectionId === row.id)?.failed ?? 0,
      attention: attention.find(a => a.connectionId === row.id)?.n ?? 0,
      errorSince: errorSince?.toISOString() ?? null,
    },
    lastSync: (() => {
      const sync = syncs.find(s => s.connectionId === row.id);
      return sync ? { at: sync.startedAt.toISOString(), items: sync.items, rejected: sync.rejected, rejections: sync.rejections.slice(0, 3), error: sync.error } : null;
    })(),
    waiting: waiting.find(w => w.connectionId === row.id)?.n ?? 0,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    keySavedAt: keys.find(key => key.name === secretName(row.provider))?.updatedAt.toISOString() ?? null,
  }));
}

/** Asks the partner; a refusal becomes a VALIDATION_ERROR on the field it concerns. */
async function check(config: ChannelConfig, provider: Provider, http?: Http): Promise<PartnerProperty> {
  try {
    return await channelProviderFor(provider).checkConnection(config, http);
  } catch (error) {
    if (error instanceof ChannelError) {
      const code = error.reason === 'unavailable' || error.reason === 'rate_limited' ? 'CONFLICT' : 'VALIDATION_ERROR';
      throw new DomainError(code, error.message, { fieldErrors: { [FIELD_OF[error.reason]]: [error.reason] } });
    }
    throw error;
  }
}

/**
 * Connects the property to a partner, or changes its connection: checks the key and the partner
 * property first, refuses a partner property in another currency, then saves. A new connection starts
 * as `draft` (mapping is Unit 9.2).
 */
export async function connectChannel(ctx: TenantContext, tx: DbExecutor, input: ConnectChannelData, audit: Audit, http?: Http) {
  const provider = channelProviderFor(input.provider);
  if (!provider.live && !input.testMode) {
    throw new DomainError('VALIDATION_ERROR', 'The fake channel only runs in test mode.', { fieldErrors: { testMode: ['test_only'] } });
  }
  const existing = await liveConnection(tx, ctx, input.provider);
  const apiKey = input.provider === 'fake' ? 'fake' : input.apiKey ?? await storedKey(tx, ctx, input.provider);
  if (!apiKey) {
    throw new DomainError('VALIDATION_ERROR', 'Enter the API key.', { fieldErrors: { apiKey: ['required'] } });
  }
  const keyring = loadKeyring();
  if (input.apiKey && input.provider !== 'fake' && !keyring) {
    throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { apiKey: ['no_encryption'] } });
  }

  const partner = await check({ apiKey, testMode: input.testMode, partnerPropertyId: input.partnerPropertyId }, input.provider, http);
  if (partner.currency && partner.currency !== ctx.currency) {
    throw new DomainError('VALIDATION_ERROR', `The partner property sells in ${partner.currency}; this property is in ${ctx.currency}.`, { fieldErrors: { partnerPropertyId: ['currency_mismatch'] } });
  }

  const keyReplaced = Boolean(input.apiKey) && input.provider !== 'fake';
  if (keyReplaced) {
    const sealed = encryptSecret(keyring!, secretContext(ctx, input.provider), input.apiKey!);
    await tx
      .insert(propertySecret)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, name: secretName(input.provider), ...sealed, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: [propertySecret.propertyId, propertySecret.name], set: { ...sealed, updatedBy: ctx.userId, updatedAt: new Date() } });
  }

  const now = new Date();
  const checked = { partnerPropertyName: partner.name, lastCheckedAt: now, lastOkAt: now, lastError: null, updatedAt: now };
  const [saved] = existing
    ? await tx
        .update(channelConnection)
        .set({ testMode: input.testMode, partnerPropertyId: input.partnerPropertyId, ...checked, status: existing.status === 'error' ? 'active' : existing.status })
        .where(eq(channelConnection.id, existing.id))
        .returning({ id: channelConnection.id, status: channelConnection.status })
    : await tx
        .insert(channelConnection)
        .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, provider: input.provider, testMode: input.testMode, partnerPropertyId: input.partnerPropertyId, connectedBy: ctx.userId, ...checked })
        .returning({ id: channelConnection.id, status: channelConnection.status });

  await audit({
    action: 'channel.connect',
    entityType: 'channel_connection',
    entityId: saved!.id,
    before: existing ? { testMode: existing.testMode, partnerPropertyId: existing.partnerPropertyId } : undefined,
    after: { provider: input.provider, testMode: input.testMode, partnerPropertyId: input.partnerPropertyId, keyReplaced },
  });
  return { id: saved!.id, status: saved!.status, partnerPropertyName: partner.name };
}

export async function ownConnection(tx: DbExecutor, ctx: TenantContext, connectionId: string) {
  const [row] = await tx
    .select()
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, ctx.orgId), eq(channelConnection.propertyId, ctx.propertyId), eq(channelConnection.id, connectionId)));
  if (!row || row.status === 'disconnected') {
    throw new DomainError('NOT_FOUND', 'This connection doesn\'t exist.');
  }
  return row;
}

/**
 * Checks a connection with the stored key and records the outcome. A failure is a result, not an error,
 * so it is saved: an active connection the partner refuses turns `error`, and one that works again
 * goes back to `active`.
 */
export async function testChannel(ctx: TenantContext, tx: DbExecutor, connectionId: string, audit: Audit, http?: Http) {
  const row = await ownConnection(tx, ctx, connectionId);
  const apiKey = row.provider === 'fake' ? 'fake' : await storedKey(tx, ctx, row.provider);
  const now = new Date();
  let outcome: { ok: true; partnerPropertyName: string } | { ok: false; reason: ChannelErrorReason | 'no_key' };
  if (!apiKey) {
    outcome = { ok: false, reason: 'no_key' };
  } else {
    try {
      const partner = await channelProviderFor(row.provider).checkConnection({ apiKey, testMode: row.testMode, partnerPropertyId: row.partnerPropertyId }, http);
      outcome = { ok: true, partnerPropertyName: partner.name };
    } catch (error) {
      if (!(error instanceof ChannelError)) {
        throw error;
      }
      outcome = { ok: false, reason: error.reason };
    }
  }
  const status = outcome.ok
    ? (row.status === 'error' ? 'active' : row.status)
    : (row.status === 'active' ? 'error' : row.status);
  await tx
    .update(channelConnection)
    .set(outcome.ok
      ? { status, partnerPropertyName: outcome.partnerPropertyName, lastCheckedAt: now, lastOkAt: now, lastError: null, updatedAt: now }
      : { status, lastCheckedAt: now, lastError: outcome.reason, updatedAt: now })
    .where(eq(channelConnection.id, row.id));
  // Back from `error`: send what piled up while it failed (Unit 9.3)
  if (outcome.ok && row.status === 'error') {
    await requestPush(tx, ctx, row.id);
  }
  await audit({ action: 'channel.test', entityType: 'channel_connection', entityId: row.id, after: { ok: outcome.ok, status, ...(outcome.ok ? {} : { reason: outcome.reason }) } });
  return { ...outcome, status };
}

/** Disconnects: no more syncing, the key is deleted, and the row stays for the booking history. */
export async function disconnectChannel(ctx: TenantContext, tx: DbExecutor, connectionId: string, audit: Audit) {
  const row = await ownConnection(tx, ctx, connectionId);
  const now = new Date();
  await tx.update(channelConnection).set({ status: 'disconnected', disconnectedAt: now, updatedAt: now }).where(eq(channelConnection.id, row.id));
  await forgetDirty(tx, ctx, row.id);
  await forgetWebhook(tx, ctx, row);
  await tx.delete(propertySecret).where(and(eq(propertySecret.orgId, ctx.orgId), eq(propertySecret.propertyId, ctx.propertyId), eq(propertySecret.name, secretName(row.provider))));
  await audit({ action: 'channel.disconnect', entityType: 'channel_connection', entityId: row.id, before: { status: row.status } });
  return { id: row.id };
}
