import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { propertySecret } from '@/models/Schema';
import { emit } from '@/server/outbox';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { channelProviderFor } from '../providers';
import { channelConnection } from '../schema';
import { storedKey } from './connections';
import 'server-only';

// The partner's "a booking changed" webhook (Unit 9.4, ARCHITECTURE §7.5). Each connection registers its
// own URL, `/api/webhooks/channels/<provider>?o=<org>&c=<connection>`, with a random secret that the
// partner sends back verbatim in a header (Channex `headers`; its HMAC signing needs an account-wide key, a
// later option). The tenant comes from the URL and is proven by the secret, which is stored encrypted for
// that connection: intake runs in withTenant like everything else, with no system lookup. A verified call
// only queues a pull: the feed is the source, so a forged or replayed call can't add a booking.

type Scope = { orgId: string; propertyId: string };
type Connection = typeof channelConnection.$inferSelect;

/** A burst of webhooks for one connection makes one pull per this window. */
const PULL_BUCKET_MS = 5_000;

// One live connection per property and provider, so one secret per provider; the encryption context binds
// it to the connection, so a secret can't be replayed for another one
const secretName = (provider: Connection['provider']) => `${provider}.webhook`;
const secretContext = (scope: Scope, connection: Pick<Connection, 'id' | 'provider'>) => `${scope.propertyId}/${secretName(connection.provider)}/${connection.id}`;

/** The URL the partner calls for one connection. */
const webhookUrl = (appUrl: string, connection: Pick<Connection, 'orgId' | 'id' | 'provider'>) =>
  `${appUrl.replace(/\/+$/, '')}/api/webhooks/channels/${connection.provider}?${new URLSearchParams({ o: connection.orgId, c: connection.id })}`;

/**
 * Registers the booking webhook with the partner when a connection starts syncing and has none. Best
 * effort: without a public app URL or when the partner refuses, bookings still arrive by the two-minute
 * poll, and the next start tries again.
 */
export async function ensureWebhook(tx: DbExecutor, ctx: TenantContext, connection: Connection, appUrl: string | undefined) {
  const keyring = loadKeyring();
  if (connection.webhookId || !appUrl || !keyring) {
    return { webhook: connection.webhookId ? 'kept' : 'skipped' };
  }
  const secret = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  const apiKey = await storedKey(tx, ctx, connection.provider);
  let id: string;
  try {
    ({ id } = await channelProviderFor(connection.provider).registerWebhook(
      { apiKey: apiKey ?? '', testMode: connection.testMode, partnerPropertyId: connection.partnerPropertyId },
      { callbackUrl: webhookUrl(appUrl, connection), secret },
    ));
  } catch {
    return { webhook: 'failed' };
  }
  const sealed = encryptSecret(keyring, secretContext(ctx, connection), secret);
  await tx
    .insert(propertySecret)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, name: secretName(connection.provider), ...sealed, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: [propertySecret.propertyId, propertySecret.name], set: { ...sealed, updatedBy: ctx.userId, updatedAt: new Date() } });
  await tx.update(channelConnection).set({ webhookId: id.slice(0, 100) }).where(eq(channelConnection.id, connection.id));
  return { webhook: 'registered' };
}

/** Deletes a connection's webhook secret (on disconnect): later calls are refused. */
export async function forgetWebhook(tx: DbExecutor, scope: Scope, connection: Pick<Connection, 'id' | 'provider'>) {
  await tx.delete(propertySecret).where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, secretName(connection.provider))));
  await tx.update(channelConnection).set({ webhookId: null }).where(eq(channelConnection.id, connection.id));
}

function same(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type WebhookOutcome = 'queued' | 'unknown_connection' | 'invalid_secret';

/** A webhook call for `connectionId`: checks the secret, then queues a pull of the booking feed. */
export async function receiveWebhook(tx: DbExecutor, orgId: string, connectionId: string, provider: string, presented: string | null): Promise<WebhookOutcome> {
  const [connection] = await tx
    .select({ id: channelConnection.id, propertyId: channelConnection.propertyId, provider: channelConnection.provider, status: channelConnection.status })
    .from(channelConnection)
    .where(and(eq(channelConnection.orgId, orgId), eq(channelConnection.id, connectionId)));
  if (!connection || connection.provider !== provider || connection.status === 'disconnected') {
    return 'unknown_connection';
  }
  const scope = { orgId, propertyId: connection.propertyId };
  const [stored] = await tx
    .select({ ciphertext: propertySecret.ciphertext, keyVersion: propertySecret.keyVersion })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, orgId), eq(propertySecret.propertyId, connection.propertyId), eq(propertySecret.name, secretName(connection.provider))));
  const keyring = loadKeyring();
  if (!stored || !keyring || !presented || !same(presented, decryptSecret(keyring, secretContext(scope, connection), stored))) {
    return 'invalid_secret';
  }
  await emit(tx, 'channel.pull', { propertyId: connection.propertyId, connectionId: connection.id }, { dedupeKey: `${connection.id}:hook:${Math.floor(Date.now() / PULL_BUCKET_MS)}` });
  return 'queued';
}
