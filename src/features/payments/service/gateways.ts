import type { SaveGatewayData } from '../model';
import type { ProviderConfig } from '../providers/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { DomainError } from '@/server/errors';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { paymentGateway, propertySecret } from '../schema';
import 'server-only';

// Gateway settings and their credentials per property (FR-11.5, Unit 4.5). The secret key is encrypted
// at rest, bound to its property and name, and only ever decrypted on the server to call the provider.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;
type Provider = 'khalti' | 'fonepay';

const secretName = (provider: Provider) => `${provider}.secret_key`;
const context = (scope: Scope, name: string) => `${scope.propertyId}/${name}`;

/** A gateway's settings for the settings page: never the key, only whether one is stored. */
export async function gatewaySettings(tx: DbExecutor, scope: Scope, provider: Provider) {
  const [settings] = await tx
    .select({ enabled: paymentGateway.enabled, testMode: paymentGateway.testMode, updatedAt: paymentGateway.updatedAt })
    .from(paymentGateway)
    .where(and(eq(paymentGateway.orgId, scope.orgId), eq(paymentGateway.propertyId, scope.propertyId), eq(paymentGateway.provider, provider)));
  const [secret] = await tx
    .select({ updatedAt: propertySecret.updatedAt })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, secretName(provider))));
  return {
    enabled: settings?.enabled ?? false,
    testMode: settings?.testMode ?? true,
    keySavedAt: secret?.updatedAt.toISOString() ?? null,
    encryptionReady: loadKeyring() !== null,
  };
}

/**
 * The credentials to call a provider with, or a CONFLICT naming what's missing: the gateway is off,
 * no key is stored, or ENCRYPTION_KEY isn't configured. Verifying or refunding money already asked for
 * passes `requireEnabled: false`: switching a gateway off stops new requests, not the old ones.
 */
export async function gatewayConfig(tx: DbExecutor, scope: Scope, provider: Provider, options: { requireEnabled?: boolean } = {}): Promise<ProviderConfig> {
  const [settings] = await tx
    .select({ enabled: paymentGateway.enabled, testMode: paymentGateway.testMode })
    .from(paymentGateway)
    .where(and(eq(paymentGateway.orgId, scope.orgId), eq(paymentGateway.propertyId, scope.propertyId), eq(paymentGateway.provider, provider)));
  const [secret] = await tx
    .select({ ciphertext: propertySecret.ciphertext, keyVersion: propertySecret.keyVersion })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, secretName(provider))));
  const keyring = loadKeyring();
  if (!settings || (!settings.enabled && options.requireEnabled !== false) || !secret) {
    throw new DomainError('CONFLICT', `${provider} isn't set up for this property.`, { fieldErrors: { provider: ['not_configured'] } });
  }
  if (!keyring) {
    throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { provider: ['no_encryption'] } });
  }
  return { secretKey: decryptSecret(keyring, context(scope, secretName(provider)), secret), testMode: settings.testMode };
}

/** Saves a gateway's switch, mode and (when given) a new secret key. Never audits the key itself. */
export async function saveGateway(ctx: TenantContext, tx: DbExecutor, input: SaveGatewayData, audit: Audit) {
  const name = secretName(input.provider);
  const [stored] = await tx
    .select({ id: propertySecret.id })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, ctx.orgId), eq(propertySecret.propertyId, ctx.propertyId), eq(propertySecret.name, name)));
  if (input.enabled && !stored && !input.secretKey) {
    throw new DomainError('VALIDATION_ERROR', 'Enter the secret key to switch the gateway on.', { fieldErrors: { secretKey: ['required'] } });
  }
  if (input.secretKey) {
    const keyring = loadKeyring();
    if (!keyring) {
      throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { secretKey: ['no_encryption'] } });
    }
    const sealed = encryptSecret(keyring, context(ctx, name), input.secretKey);
    await tx
      .insert(propertySecret)
      .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, name, ...sealed, updatedBy: ctx.userId })
      .onConflictDoUpdate({ target: [propertySecret.propertyId, propertySecret.name], set: { ...sealed, updatedBy: ctx.userId, updatedAt: new Date() } });
  }
  await tx
    .insert(paymentGateway)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, provider: input.provider, enabled: input.enabled, testMode: input.testMode, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: [paymentGateway.propertyId, paymentGateway.provider], set: { enabled: input.enabled, testMode: input.testMode, updatedBy: ctx.userId, updatedAt: new Date() } });
  await audit({
    action: 'payment_provider.save',
    entityType: 'payment_gateway',
    entityId: input.provider,
    after: { enabled: input.enabled, testMode: input.testMode, keyReplaced: Boolean(input.secretKey) },
  });
  return { provider: input.provider };
}
