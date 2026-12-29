import type { SaveGatewayData } from '../model';
import type { GatewayName, ProviderConfig } from '../providers/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { fakePaymentsEnabled } from '@/libs/FakePaymentsEnv';
import { loadKeyring } from '@/libs/KeyringEnv';
import { DomainError } from '@/server/errors';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { gatewaysFor } from '../providers';
import { razorpayKeyMatchesMode } from '../providers/razorpay';
import { stripeKeyMatchesMode } from '../providers/stripe';
import { paymentGateway, propertySecret } from '../schema';
import 'server-only';

// Gateway settings and their credentials per property (FR-11.5, Units 4.5–4.6). The credentials are one
// JSON bundle per provider, encrypted at rest, bound to its property and name, and only ever decrypted on
// the server to call the provider.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;
type Provider = GatewayName;

const secretName = (provider: Provider) => `${provider}.credentials`;

/** The fields each provider's credentials consist of, all required together. */
const FIELDS = {
  khalti: ['secretKey'],
  fonepay: ['merchantCode', 'username', 'password', 'secretKey'],
  // Unit 12.4: the hotel's own accounts; the webhook secret checks the events Stripe and Razorpay send
  stripe: ['secretKey', 'webhookSecret'],
  razorpay: ['keyId', 'secretKey', 'webhookSecret'],
} as const satisfies Record<Provider, readonly (keyof Omit<ProviderConfig, 'testMode'>)[]>;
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
export async function gatewayConfig(tx: DbExecutor, scope: Scope, provider: Provider | 'fake', options: { requireEnabled?: boolean } = {}): Promise<ProviderConfig> {
  if (provider === 'fake') {
    return fakeConfig(tx, scope, options);
  }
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
  const credentials = JSON.parse(decryptSecret(keyring, context(scope, secretName(provider)), secret)) as Omit<ProviderConfig, 'testMode'>;
  return { ...credentials, testMode: settings.testMode };
}

/** The fake gateway (Unit 10.3) has no credentials: switched on for the property, and PAYMENTS_FAKE=1. */
async function fakeConfig(tx: DbExecutor, scope: Scope, options: { requireEnabled?: boolean }): Promise<ProviderConfig> {
  const [settings] = await tx
    .select({ enabled: paymentGateway.enabled })
    .from(paymentGateway)
    .where(and(eq(paymentGateway.orgId, scope.orgId), eq(paymentGateway.propertyId, scope.propertyId), eq(paymentGateway.provider, 'fake')));
  if (!fakePaymentsEnabled() || !settings || (!settings.enabled && options.requireEnabled !== false)) {
    throw new DomainError('CONFLICT', 'fake isn\'t set up for this property.', { fieldErrors: { provider: ['not_configured'] } });
  }
  return { secretKey: '', testMode: true };
}

/**
 * The gateways a guest can pay with on the hotel's website (Unit 10.3): switched on, holding their
 * credentials, and taking the property's currency. The fake gateway counts only with PAYMENTS_FAKE=1.
 */
export async function onlineGateways(tx: DbExecutor, scope: Scope, currency: string): Promise<Array<Provider | 'fake'>> {
  const rows = await tx
    .select({ provider: paymentGateway.provider })
    .from(paymentGateway)
    .where(and(eq(paymentGateway.orgId, scope.orgId), eq(paymentGateway.propertyId, scope.propertyId), eq(paymentGateway.enabled, true)));
  const secrets = new Set((await tx
    .select({ name: propertySecret.name })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId)))).map(row => row.name));
  const ready = loadKeyring() !== null;
  return rows
    .map(row => row.provider)
    .filter(provider => provider === 'fake'
      ? fakePaymentsEnabled()
      : ready && secrets.has(secretName(provider)) && (gatewaysFor(currency) as string[]).includes(provider))
    .sort();
}

/** Saves a gateway's switch, mode and (when all given) new credentials. Never audits the credentials. */
export async function saveGateway(ctx: TenantContext, tx: DbExecutor, input: SaveGatewayData, audit: Audit) {
  const name = secretName(input.provider);
  const [stored] = await tx
    .select({ id: propertySecret.id })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, ctx.orgId), eq(propertySecret.propertyId, ctx.propertyId), eq(propertySecret.name, name)));
  const fields: readonly string[] = FIELDS[input.provider];
  const given = Object.fromEntries(fields.map(field => [field, (input as Record<string, unknown>)[field] as string | null]));
  const missing = fields.filter(field => !given[field]);
  const replacing = missing.length < fields.length;
  // All or nothing: new credentials replace the old as a set; none keeps them
  if ((replacing || (input.enabled && !stored)) && missing.length > 0) {
    throw new DomainError('VALIDATION_ERROR', 'Enter all the credentials.', { fieldErrors: Object.fromEntries(missing.map(field => [field, ['required']])) });
  }
  // Stripe and Razorpay keys carry their mode: a test key can't take live payments (Unit 12.4)
  if (replacing && input.provider === 'stripe' && !stripeKeyMatchesMode(given.secretKey!, input.testMode)) {
    throw new DomainError('VALIDATION_ERROR', 'The key is for the other mode.', { fieldErrors: { secretKey: [input.testMode ? 'live_key_in_test' : 'test_key_in_live'] } });
  }
  if (replacing && input.provider === 'razorpay' && !razorpayKeyMatchesMode(given.keyId!, input.testMode)) {
    throw new DomainError('VALIDATION_ERROR', 'The key is for the other mode.', { fieldErrors: { keyId: [input.testMode ? 'live_key_in_test' : 'test_key_in_live'] } });
  }
  if (replacing) {
    const keyring = loadKeyring();
    if (!keyring) {
      throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { secretKey: ['no_encryption'] } });
    }
    const sealed = encryptSecret(keyring, context(ctx, name), JSON.stringify(given));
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
    after: { enabled: input.enabled, testMode: input.testMode, keyReplaced: replacing },
  });
  return { provider: input.provider };
}
