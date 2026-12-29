import type { Http, LookupStatus, PaymentProvider, ProviderConfig } from './types';
import { STRIPE_API, STRIPE_VERSION, stripeForm } from '@/utils/stripe';
import { ProviderError } from './types';

// Stripe Checkout for guest payments outside Nepal (Unit 12.4, FR-24.4, ADR-040). The hotel's own Stripe
// account: its secret key (sk_test_ or sk_live_, which decides the mode) and the signing secret of a
// webhook endpoint it adds for this property. We ask Stripe for a hosted Checkout page for the amount; the
// guest pays there and comes back to our return URL. The session, looked up with the hotel's key, is the
// only proof of payment: neither the return nor a webhook posts money by itself.
// https://docs.stripe.com/api/checkout/sessions

const TIMEOUT_MS = 15_000;
/** How long a Checkout page stays payable: Stripe allows 30 minutes to 24 hours. */
const EXPIRY_MINUTES = 60;

/**
 * Currencies we let Stripe take: those where Stripe's minor unit is the ISO one we store (so the bigint
 * goes over as is) and charges have no rounding rule of their own. Not HUF, ISK, TWD, UGX (Stripe's
 * special cases) nor three-decimal currencies. NPR stays with Khalti and Fonepay.
 */
const MINIMUMS: Record<string, bigint> = {
  USD: 50n,
  EUR: 50n,
  GBP: 30n,
  AUD: 50n,
  CAD: 50n,
  NZD: 50n,
  SGD: 50n,
  HKD: 400n,
  JPY: 50n,
  CHF: 50n,
  SEK: 300n,
  NOK: 300n,
  DKK: 250n,
  AED: 200n,
  THB: 1000n,
  MYR: 200n,
  INR: 50n,
};

const STATUSES: Record<string, LookupStatus> = { open: 'pending', expired: 'expired' };

/** A test key in live mode (or the other way round) would charge real cards in a test or never pay out. */
export function stripeKeyMatchesMode(secretKey: string, testMode: boolean) {
  return /^[rs]k_test_/.test(secretKey) === testMode;
}

async function call(http: Http, config: ProviderConfig, method: 'GET' | 'POST', path: string, form?: URLSearchParams, idempotencyKey?: string) {
  if (!stripeKeyMatchesMode(config.secretKey, config.testMode)) {
    throw new ProviderError('unauthorized', config.testMode ? 'Stripe needs a test key (sk_test_) in test mode.' : 'Stripe needs a live key (sk_live_) in live mode.');
  }
  let response: Response;
  try {
    response = await http(`${STRIPE_API}${path}`, {
      method,
      headers: {
        'Authorization': `Bearer ${config.secretKey}`,
        'Stripe-Version': STRIPE_VERSION,
        ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: form?.toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    throw new ProviderError('unavailable', `Stripe is unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    // Never the key: Stripe's error carries its own message and type
    const detail = (data?.error ?? null) as { type?: string; code?: string; message?: string } | null;
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError('unauthorized', 'Stripe refused the secret key.', detail);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new ProviderError('unavailable', `Stripe answered ${response.status}.`, detail);
    }
    throw new ProviderError('rejected', `Stripe rejected the request (${detail?.code ?? response.status}).`, detail);
  }
  if (!data) {
    throw new ProviderError('unavailable', 'Stripe answered without a body.');
  }
  return data;
}

export const stripe: PaymentProvider = {
  name: 'stripe',
  currencies: Object.keys(MINIMUMS),
  minimum: currency => MINIMUMS[currency] ?? 50n,
  reportsAmount: true,
  defaultExpiryMinutes: EXPIRY_MINUTES,

  async initiate(config, request, http = fetch) {
    const expiresAt = new Date(Date.now() + EXPIRY_MINUTES * 60_000);
    const data = await call(http, config, 'POST', '/v1/checkout/sessions', stripeForm({
      mode: 'payment',
      client_reference_id: request.orderId,
      success_url: request.returnUrl,
      // Cancelling on Stripe's page comes back the same way: the lookup says it is still open
      cancel_url: request.returnUrl,
      expires_at: Math.floor(expiresAt.getTime() / 1000),
      line_items: [{ quantity: 1, price_data: { currency: request.currency.toLowerCase(), unit_amount: request.amountMinor, product_data: { name: request.orderName } } }],
      metadata: { intent_id: request.orderId },
      payment_intent_data: { metadata: { intent_id: request.orderId } },
    }), request.orderId);
    if (typeof data.id !== 'string' || typeof data.url !== 'string') {
      throw new ProviderError('rejected', 'Stripe didn\'t return a Checkout page.', data);
    }
    return {
      providerRef: data.id,
      paymentUrl: data.url,
      qrPayload: null,
      expiresAt: typeof data.expires_at === 'number' ? new Date(data.expires_at * 1000) : expiresAt,
    };
  },

  async lookup(config, sessionId, http = fetch) {
    const data = await call(http, config, 'GET', `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`);
    const status = typeof data.status === 'string' ? data.status : 'unknown';
    const paid = data.payment_status;
    const intent = typeof data.payment_intent === 'string' ? data.payment_intent : (data.payment_intent as { id?: string } | null)?.id ?? null;
    const total = data.amount_total;
    return {
      // A complete session is paid only once Stripe says so (bank debits settle later)
      status: status === 'complete' ? (paid === 'paid' ? 'succeeded' : 'pending') : STATUSES[status] ?? 'pending',
      amountMinor: typeof total === 'number' && Number.isSafeInteger(total) ? BigInt(total) : null,
      transactionId: intent,
      providerStatus: `${status}/${typeof paid === 'string' ? paid : 'unknown'}`,
      raw: { id: data.id, status, payment_status: paid, amount_total: total, currency: data.currency, payment_intent: intent },
    };
  },

  async refund(config, refund, http = fetch) {
    await call(http, config, 'POST', '/v1/refunds', stripeForm({ payment_intent: refund.transactionId, amount: refund.amountMinor }));
  },
};
