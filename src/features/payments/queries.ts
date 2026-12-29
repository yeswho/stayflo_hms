import type { GatewayName } from './providers/types';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm';
import { withTenant } from '@/server/db';
import { gatewaysFor } from './providers';
import { paymentIntent } from './schema';
import { gatewaySettings } from './service/gateways';
import 'server-only';

export type GatewaySettingsView = Awaited<ReturnType<typeof gatewaySettings>>;

type Provider = GatewayName;

/** Each gateway's settings for the settings page (Units 4.5–4.6). Never the credentials. */
export function getGatewaySettings(ctx: TenantContext): Promise<Record<Provider, GatewaySettingsView>> {
  return withTenant(ctx, async tx => ({
    khalti: await gatewaySettings(tx, ctx, 'khalti'),
    fonepay: await gatewaySettings(tx, ctx, 'fonepay'),
    stripe: await gatewaySettings(tx, ctx, 'stripe'),
    razorpay: await gatewaySettings(tx, ctx, 'razorpay'),
  }));
}

/** The gateways staff can ask a payment through here: in its currency, switched on, with credentials, and encryption configured. */
export async function getCollectableGateways(ctx: TenantContext): Promise<Provider[]> {
  const settings = await getGatewaySettings(ctx);
  return gatewaysFor(ctx.currency).filter(provider => settings[provider].enabled && settings[provider].keySavedAt && settings[provider].encryptionReady);
}

export type IntentView = {
  id: string;
  folioId: string;
  provider: GatewayName | 'fake';
  amountMinor: string;
  status: 'created' | 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded';
  paymentUrl: string | null;
  expiresAt: string | null;
  failure: string | null;
  testMode: boolean;
  createdAt: string;
};

/** A folio's gateway requests: those still waiting, and those settled in the last day (newest first). */
export function getIntents(ctx: TenantContext, folioIds: string[]): Promise<IntentView[]> {
  if (folioIds.length === 0) {
    return Promise.resolve([]);
  }
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(paymentIntent)
      .where(and(
        eq(paymentIntent.orgId, ctx.orgId),
        eq(paymentIntent.propertyId, ctx.propertyId),
        inArray(paymentIntent.folioId, folioIds),
        or(eq(paymentIntent.status, 'pending'), gt(paymentIntent.updatedAt, new Date(Date.now() - 24 * 60 * 60_000))),
      ))
      .orderBy(desc(paymentIntent.createdAt))
      .limit(20);
    return rows.map(row => ({
      id: row.id,
      folioId: row.folioId,
      provider: row.provider,
      amountMinor: row.amountMinor.toString(),
      status: row.status,
      paymentUrl: row.status === 'pending' ? row.paymentUrl : null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      failure: row.failure,
      testMode: row.testMode,
      createdAt: row.createdAt.toISOString(),
    }));
  });
}
