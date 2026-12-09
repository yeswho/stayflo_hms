import type { TenantContext } from '@/server/tenant';
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm';
import { withTenant } from '@/server/db';
import { paymentIntent } from './schema';
import { gatewaySettings } from './service/gateways';
import 'server-only';

export type GatewaySettingsView = Awaited<ReturnType<typeof gatewaySettings>>;

/** Khalti's settings for the settings page (Unit 4.5). Never the key. */
export function getGatewaySettings(ctx: TenantContext): Promise<{ khalti: GatewaySettingsView }> {
  return withTenant(ctx, async tx => ({ khalti: await gatewaySettings(tx, ctx, 'khalti') }));
}

/** Whether staff can ask for a Khalti payment here: switched on, with a key, and encryption configured. */
export async function getCollectableGateways(ctx: TenantContext): Promise<Array<'khalti'>> {
  const { khalti } = await getGatewaySettings(ctx);
  return khalti.enabled && khalti.keySavedAt && khalti.encryptionReady ? ['khalti'] : [];
}

export type IntentView = {
  id: string;
  folioId: string;
  provider: 'khalti' | 'fonepay';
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
