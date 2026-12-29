import type { CreateIntentData, GatewayRefundData } from '../model';
import type { GatewayName, Http } from '../providers/types';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq } from 'drizzle-orm';
import { lockFolio, recordGatewayPayment, refundPayment } from '@/features/folio';
import { payment, property } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { toDecimalString, toMinor } from '@/utils/money';
import { verifyStripeSignature } from '@/utils/stripe';
import { providerFor } from '../providers';
import { verifyNotification } from '../providers/fonepay';
import { verifyRazorpaySignature } from '../providers/razorpay';
import { ProviderError } from '../providers/types';
import { paymentIntent } from '../schema';
import { gatewayConfig } from './gateways';
import 'server-only';

// Gateway payments (FR-11.2, FR-11.4, ADR-012; Unit 4.5). An intent asks the provider for a payment page;
// the guest pays there; we learn of it from the callback, a staff "Check status" or the poll job, and in
// every case ask the provider's lookup before posting. Settling locks the intent, so a callback arriving
// twice, or with the poll, posts once (and payment.payment_intent_id is unique as a backstop).

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId?: string };
type Deps = { http?: Http; now?: Date };

/** An intent still pending this long after its link expired is given up as expired. */
const STALE_MS = 30 * 60_000;

/** The ledger's payment method for a gateway: the fake one (Unit 10.3) books as `other`. */
const ledgerMethod = (provider: GatewayName | 'fake') => (provider === 'fake' ? 'other' as const : provider);

/** A provider failure as a domain error the form can explain. */
function providerFailure(error: unknown): never {
  if (error instanceof ProviderError) {
    throw new DomainError('CONFLICT', error.message, { fieldErrors: { provider: [error.reason] }, cause: error });
  }
  throw error;
}

/**
 * Creates an intent for `amount` on an open folio window and asks the provider for a payment page. The
 * guest's browser comes back to `/api/webhooks/<provider>` with the org and intent in the query, so the
 * callback can open a tenant transaction without trusting anything else in it.
 */
export async function createIntent(ctx: TenantContext, tx: DbExecutor, input: CreateIntentData, audit: Audit, deps: Deps & { origin: string }) {
  let amountMinor: bigint;
  try {
    amountMinor = toMinor(input.amount, ctx.currency);
  } catch {
    throw new DomainError('VALIDATION_ERROR', 'Too many decimal places for this currency.', { fieldErrors: { amount: ['decimals'] } });
  }
  return requestPayment(ctx, tx, { folioId: input.folioId, provider: input.provider, amountMinor }, audit, deps);
}

/**
 * The request itself, for staff (`createIntent`) and for a guest booking on the hotel's website (Unit 10.3),
 * which passes `returnUrl`: after the provider's page and our callback, the guest's browser goes there
 * (stored on the intent, so the callback never takes a destination from the request).
 */
export async function requestPayment(
  ctx: TenantContext,
  tx: DbExecutor,
  input: { folioId: string; provider: GatewayName | 'fake'; amountMinor: bigint; returnUrl?: string; orderName?: string },
  audit: Audit,
  deps: Deps & { origin: string },
) {
  const provider = providerFor(input.provider);
  const window = await lockFolio(tx, ctx, input.folioId);
  if (!provider.currencies.includes(ctx.currency)) {
    throw new DomainError('CONFLICT', `${input.provider} only takes ${provider.currencies.join(', ')}.`, { fieldErrors: { provider: ['currency'] } });
  }
  const { amountMinor } = input;
  const minimum = provider.minimum(ctx.currency);
  if (amountMinor < minimum) {
    throw new DomainError('VALIDATION_ERROR', 'Below the gateway\'s minimum.', { fieldErrors: { amount: ['minimum', toDecimalString(minimum, ctx.currency)] } });
  }
  const config = await gatewayConfig(tx, ctx, input.provider);
  const id = crypto.randomUUID();
  await tx.insert(paymentIntent).values({
    id,
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    folioId: window.id,
    provider: input.provider,
    amountMinor,
    currency: ctx.currency,
    testMode: config.testMode,
    returnUrl: input.returnUrl ?? null,
    createdBy: ctx.userId,
  });
  const returnUrl = new URL(`/api/webhooks/${input.provider === 'fake' ? 'khalti' : input.provider}`, deps.origin);
  returnUrl.searchParams.set('o', ctx.orgId);
  returnUrl.searchParams.set('i', id);
  const initiated = await provider
    .initiate(config, {
      amountMinor,
      currency: ctx.currency,
      orderId: id,
      orderName: (input.orderName ?? `${ctx.propertyName} · ${window.payeeName}`).slice(0, 100),
      returnUrl: returnUrl.toString(),
      websiteUrl: input.returnUrl ? new URL(input.returnUrl).origin : deps.origin,
    }, deps.http)
    .catch(providerFailure);
  await tx
    .update(paymentIntent)
    .set({ status: 'pending', providerRef: initiated.providerRef, paymentUrl: initiated.paymentUrl, qrPayload: initiated.qrPayload, expiresAt: initiated.expiresAt, updatedAt: new Date() })
    .where(eq(paymentIntent.id, id));
  await audit({ action: 'payment.intent_create', entityType: 'payment_intent', entityId: id, after: { folioId: window.id, provider: input.provider, amount: toDecimalString(amountMinor, ctx.currency), testMode: config.testMode } });
  return { id, provider: input.provider, paymentUrl: initiated.paymentUrl, qrPayload: initiated.qrPayload, expiresAt: initiated.expiresAt.toISOString(), amountMinor: amountMinor.toString() };
}

/**
 * Asks the provider whether an intent was paid and acts on the answer, once: posts the payment when the
 * provider confirms the full amount, marks it failed when the amount differs (tampering) or the guest
 * cancelled, expired when the link lapsed. Final intents are returned as they are. `expectRef` (from a
 * callback) must match the provider reference we stored. Provider errors propagate as ProviderError.
 */
export async function settleIntent(tx: DbExecutor, scope: Scope, intentId: string, deps: Deps & { expectRef?: string } = {}) {
  const [intent] = await tx
    .select()
    .from(paymentIntent)
    .where(and(eq(paymentIntent.orgId, scope.orgId), eq(paymentIntent.id, intentId), scope.propertyId ? eq(paymentIntent.propertyId, scope.propertyId) : undefined))
    .for('update');
  if (!intent) {
    return null;
  }
  const result = (status: typeof intent.status, extra: { paymentId?: string | null; failure?: string | null } = {}) =>
    ({ id: intent.id, propertyId: intent.propertyId, folioId: intent.folioId, status, amountMinor: intent.amountMinor.toString(), paymentId: extra.paymentId ?? intent.paymentId, failure: extra.failure ?? intent.failure, returnUrl: intent.returnUrl });
  if (deps.expectRef !== undefined && deps.expectRef !== intent.providerRef) {
    return { ...result(intent.status), ignored: 'reference_mismatch' as const };
  }
  if (intent.status !== 'pending' || !intent.providerRef) {
    return result(intent.status);
  }
  const where = { orgId: intent.orgId, propertyId: intent.propertyId };
  // The intent's own mode, not today's setting: a sandbox link is looked up in the sandbox
  const config = { ...await gatewayConfig(tx, where, intent.provider, { requireEnabled: false }), testMode: intent.testMode };
  const lookup = await providerFor(intent.provider).lookup(config, intent.providerRef, deps.http);
  const now = deps.now ?? new Date();
  const finish = async (status: 'succeeded' | 'failed' | 'expired', extra: { paymentId?: string; failure?: string } = {}) => {
    await tx
      .update(paymentIntent)
      .set({ status, raw: lookup.raw, transactionId: lookup.transactionId, paymentId: extra.paymentId ?? null, failure: extra.failure ?? null, updatedAt: now })
      .where(eq(paymentIntent.id, intent.id));
    await recordSystemAudit(tx, where, {
      action: `payment.intent_${status}`,
      outcome: 'succeeded',
      entityType: 'payment_intent',
      entityId: intent.id,
      after: { providerStatus: lookup.providerStatus, paid: lookup.amountMinor?.toString() ?? null, expected: intent.amountMinor.toString(), transactionId: lookup.transactionId, paymentId: extra.paymentId, failure: extra.failure },
    });
    // Whatever the money was for reacts in its own job (a website booking's hold, Unit 10.3)
    await emit(tx, 'payment.settled', { propertyId: intent.propertyId, intentId: intent.id, status }, { orgId: intent.orgId, dedupeKey: intent.id });
    return result(status, extra);
  };

  switch (lookup.status) {
    case 'succeeded': {
      // Providers that report the amount must report exactly ours; the others fix it in the QR we asked for
      const provider = providerFor(intent.provider);
      if (lookup.amountMinor === null ? provider.reportsAmount : lookup.amountMinor !== intent.amountMinor) {
        // Never post a different amount than we asked for: a tampered or mismatched payment needs a person
        return finish('failed', { failure: 'amount_mismatch' });
      }
      const [prop] = await tx.select({ businessDate: property.currentBusinessDate, currency: property.currency }).from(property).where(eq(property.id, intent.propertyId));
      const paid = await recordGatewayPayment(tx, { ...where, businessDate: prop!.businessDate, currency: prop!.currency, userId: 'system' }, {
        folioId: intent.folioId,
        method: ledgerMethod(intent.provider),
        amountMinor: intent.amountMinor,
        reference: lookup.transactionId,
        paymentIntentId: intent.id,
      });
      return finish('succeeded', { paymentId: paid.id });
    }
    case 'expired':
      return finish('expired');
    case 'failed':
      return finish('failed', { failure: lookup.providerStatus });
    case 'refunded':
      return finish('failed', { failure: 'refunded_at_provider' });
    case 'pending': {
      if (intent.expiresAt && now.getTime() - intent.expiresAt.getTime() > STALE_MS) {
        return finish('expired', { failure: 'stale' });
      }
      await tx.update(paymentIntent).set({ raw: lookup.raw, updatedAt: now }).where(eq(paymentIntent.id, intent.id));
      return result('pending');
    }
    default:
      return lookup.status satisfies never;
  }
}

/** Staff "Check status": settle one intent of this property now, with provider errors as form errors. */
export async function checkIntent(ctx: TenantContext, tx: DbExecutor, intentId: string, audit: Audit, deps: Deps = {}) {
  const settled = await settleIntent(tx, ctx, intentId, deps).catch(providerFailure);
  if (!settled) {
    throw new DomainError('NOT_FOUND', 'There is no such payment request.', { fieldErrors: { intentId: ['not_found'] } });
  }
  await audit({ action: 'payment.intent_check', entityType: 'payment_intent', entityId: intentId, after: { status: settled.status } });
  return settled;
}

/** Open intents of every org, for the poll job's fan-out (a system transaction). */
export async function openIntents(tx: DbExecutor) {
  return tx
    .select({ orgId: paymentIntent.orgId, propertyId: paymentIntent.propertyId, id: paymentIntent.id })
    .from(paymentIntent)
    .where(eq(paymentIntent.status, 'pending'));
}

/**
 * Pays a gateway payment back through the gateway (FR-11.4), then records the refund like a manual one
 * (method = the gateway, capped by what is left of the payment). The ledger rows are written first and the
 * provider is called last, so a refused refund rolls everything back. A whole refund marks the intent.
 */
export async function refundViaGateway(ctx: TenantContext, tx: DbExecutor, input: GatewayRefundData, audit: Audit, deps: Deps = {}) {
  const [row] = await tx
    .select({ method: payment.method, intentId: payment.paymentIntentId, amountMinor: payment.amountMinor, folioId: payment.folioId })
    .from(payment)
    .where(and(eq(payment.orgId, ctx.orgId), eq(payment.propertyId, ctx.propertyId), eq(payment.id, input.paymentId), eq(payment.kind, 'payment')));
  if (!row || row.folioId !== input.folioId || !row.intentId) {
    throw new DomainError('VALIDATION_ERROR', 'Refund through the gateway only a gateway payment taken on this folio.', { fieldErrors: { paymentId: ['not_gateway'] } });
  }
  const [intent] = await tx.select().from(paymentIntent).where(eq(paymentIntent.id, row.intentId)).for('update');
  const provider = providerFor(intent!.provider);
  if (!provider.refund || !intent!.transactionId) {
    throw new DomainError('CONFLICT', 'This gateway can\'t refund; refund it by hand.', { fieldErrors: { provider: ['no_refund'] } });
  }
  const refunded = await refundPayment(ctx, tx, { folioId: input.folioId, paymentId: input.paymentId, method: ledgerMethod(intent!.provider), amount: input.amount, reference: `${intent!.provider} ${intent!.transactionId}`, reason: input.reason }, audit);
  const amountMinor = BigInt(refunded.amountMinor);
  const whole = amountMinor === row.amountMinor;
  const config = { ...await gatewayConfig(tx, ctx, intent!.provider, { requireEnabled: false }), testMode: intent!.testMode };
  await provider.refund(config, { transactionId: intent!.transactionId, amountMinor: whole ? undefined : amountMinor }, deps.http).catch(providerFailure);
  if (whole) {
    await tx.update(paymentIntent).set({ status: 'refunded', updatedAt: new Date() }).where(eq(paymentIntent.id, intent!.id));
  }
  await audit({ action: 'payment.gateway_refund', entityType: 'payment_intent', entityId: intent!.id, after: { refundId: refunded.id, amount: refunded.amountMinor, whole } });
  return refunded;
}

/**
 * A Fonepay payment notification (Unit 4.6), sent to the property's own notification URL. The `DV` must
 * be Fonepay's signature under this property's secret key; then the intent its PRN names is settled
 * through the status check like any other, so even a valid notification can't post money by itself.
 */
export async function handleFonepayNotification(tx: DbExecutor, scope: { orgId: string; propertyId: string }, params: Readonly<Record<string, string | undefined>>, deps: Deps = {}) {
  const config = await gatewayConfig(tx, scope, 'fonepay', { requireEnabled: false }).catch(() => null);
  if (!config || !verifyNotification(config.secretKey, params)) {
    return { outcome: 'invalid_signature' as const };
  }
  const [intent] = await tx
    .select({ id: paymentIntent.id })
    .from(paymentIntent)
    .where(and(eq(paymentIntent.orgId, scope.orgId), eq(paymentIntent.propertyId, scope.propertyId), eq(paymentIntent.provider, 'fonepay'), eq(paymentIntent.providerRef, params.PRN ?? '')));
  if (!intent) {
    return { outcome: 'unknown_reference' as const };
  }
  const settled = await settleIntent(tx, scope, intent.id, { ...deps, expectRef: params.PRN });
  return { outcome: 'settled' as const, status: settled?.status ?? 'pending' };
}

/** The events that can change a Stripe Checkout or Razorpay payment link (Unit 12.4); others are acknowledged. */
const WEBHOOK_EVENTS = {
  stripe: ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired'],
  razorpay: ['payment_link.paid', 'payment_link.partially_paid', 'payment_link.expired', 'payment_link.cancelled'],
} as const;

/** The provider reference an event is about: the Checkout session, or the payment link. */
function webhookReference(provider: 'stripe' | 'razorpay', event: Record<string, unknown>): string | null {
  const type = provider === 'stripe' ? event.type : event.event;
  if (typeof type !== 'string' || !(WEBHOOK_EVENTS[provider] as readonly string[]).includes(type)) {
    return null;
  }
  const id = provider === 'stripe'
    ? (event.data as { object?: { id?: unknown } } | undefined)?.object?.id
    : (event.payload as { payment_link?: { entity?: { id?: unknown } } } | undefined)?.payment_link?.entity?.id;
  return typeof id === 'string' && /^[\w-]{1,128}$/.test(id) ? id : null;
}

/**
 * A Stripe or Razorpay webhook (Unit 12.4), sent to the property's own URL. The signature must be the
 * provider's over the exact body under this property's webhook secret; then the intent the event names is
 * settled through the lookup like any other, so even a valid event can't post money by itself. Delivered
 * twice (providers retry), it finds the intent final and changes nothing.
 */
export async function handleGatewayWebhook(
  tx: DbExecutor,
  scope: { orgId: string; propertyId: string },
  provider: 'stripe' | 'razorpay',
  request: { signature: string | null; body: string },
  deps: Deps = {},
) {
  const config = await gatewayConfig(tx, scope, provider, { requireEnabled: false }).catch(() => null);
  const valid = config?.webhookSecret
    ? provider === 'stripe'
      ? verifyStripeSignature(config.webhookSecret, request.signature, request.body, deps.now)
      : verifyRazorpaySignature(config.webhookSecret, request.signature, request.body)
    : false;
  if (!valid) {
    return { outcome: 'invalid_signature' as const };
  }
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(request.body) as Record<string, unknown>;
  } catch {
    return { outcome: 'ignored' as const };
  }
  const ref = webhookReference(provider, event);
  if (!ref) {
    return { outcome: 'ignored' as const };
  }
  const [intent] = await tx
    .select({ id: paymentIntent.id })
    .from(paymentIntent)
    .where(and(eq(paymentIntent.orgId, scope.orgId), eq(paymentIntent.propertyId, scope.propertyId), eq(paymentIntent.provider, provider), eq(paymentIntent.providerRef, ref)));
  if (!intent) {
    return { outcome: 'unknown_reference' as const };
  }
  const settled = await settleIntent(tx, scope, intent.id, { ...deps, expectRef: ref });
  return { outcome: 'settled' as const, intentId: intent.id, status: settled?.status ?? 'pending', returnUrl: settled?.returnUrl ?? null };
}
