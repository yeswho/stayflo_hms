import type { Http, LookupStatus, PaymentProvider, ProviderConfig } from './types';
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ProviderError } from './types';

// Razorpay Payment Links for INR guest payments (Unit 12.4, FR-24.4, ADR-040). The hotel's own Razorpay
// account: key id (rzp_test_ or rzp_live_, which decides the mode), key secret, and the secret of a webhook
// it adds for this property. Razorpay hosts the page (cards, UPI, net banking, wallets); after paying, the
// guest comes back to our return URL. The link, looked up with the hotel's key, is the only proof of
// payment. Amounts are paise. https://razorpay.com/docs/api/payments/payment-links/

const API = 'https://api.razorpay.com';
const TIMEOUT_MS = 15_000;
/** How long a link stays payable: Razorpay needs at least 15 minutes. */
const EXPIRY_MINUTES = 60;

/** Paise as a JSON number, written from the bigint's digits (no float on the way). */
const paise = (minor: bigint) => JSON.rawJSON(minor.toString());

const STATUSES: Record<string, LookupStatus> = { created: 'pending', partially_paid: 'pending', paid: 'succeeded', expired: 'expired', cancelled: 'failed' };

/** A test key id in live mode (or the other way round) can't take the payment the mode promises. */
export function razorpayKeyMatchesMode(keyId: string, testMode: boolean) {
  return keyId.startsWith('rzp_test_') === testMode;
}

/** Whether `X-Razorpay-Signature` is the HMAC-SHA256 (hex) of this exact body under the webhook secret. */
export function verifyRazorpaySignature(secret: string, signature: string | null, body: string): boolean {
  const given = signature?.trim().toLowerCase();
  if (!secret || !given || !/^[0-9a-f]{64}$/.test(given)) {
    return false;
  }
  return timingSafeEqual(createHmac('sha256', secret).update(body, 'utf8').digest(), Buffer.from(given, 'hex'));
}

async function call(http: Http, config: ProviderConfig, method: 'GET' | 'POST', path: string, body?: object) {
  const { keyId, secretKey } = config;
  if (!keyId || !secretKey) {
    throw new ProviderError('unauthorized', 'Razorpay credentials are incomplete.');
  }
  if (!razorpayKeyMatchesMode(keyId, config.testMode)) {
    throw new ProviderError('unauthorized', config.testMode ? 'Razorpay needs a test key (rzp_test_) in test mode.' : 'Razorpay needs a live key (rzp_live_) in live mode.');
  }
  let response: Response;
  try {
    response = await http(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${keyId}:${secretKey}`).toString('base64')}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    throw new ProviderError('unavailable', `Razorpay is unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    const detail = (data?.error ?? null) as { code?: string; description?: string } | null;
    if (response.status === 401 || response.status === 403) {
      throw new ProviderError('unauthorized', 'Razorpay refused the key.', detail);
    }
    if (response.status === 429 || response.status >= 500) {
      throw new ProviderError('unavailable', `Razorpay answered ${response.status}.`, detail);
    }
    throw new ProviderError('rejected', `Razorpay rejected the request (${detail?.code ?? response.status}).`, detail);
  }
  if (!data) {
    throw new ProviderError('unavailable', 'Razorpay answered without a body.');
  }
  return data;
}

type LinkPayment = { payment_id?: unknown; status?: unknown };

export const razorpay: PaymentProvider = {
  name: 'razorpay',
  currencies: ['INR'],
  // Razorpay's minimum is ₹1
  minimum: () => 100n,
  reportsAmount: true,
  defaultExpiryMinutes: EXPIRY_MINUTES,

  async initiate(config, request, http = fetch) {
    const expiresAt = new Date(Date.now() + EXPIRY_MINUTES * 60_000);
    const data = await call(http, config, 'POST', '/v1/payment_links', {
      amount: paise(request.amountMinor),
      currency: request.currency,
      accept_partial: false,
      reference_id: request.orderId,
      description: request.orderName,
      expire_by: Math.floor(expiresAt.getTime() / 1000),
      callback_url: request.returnUrl,
      callback_method: 'get',
      // We show the link ourselves; Razorpay shouldn't message anyone
      notify: { sms: false, email: false },
      reminder_enable: false,
      notes: { intent_id: request.orderId },
    });
    if (typeof data.id !== 'string' || typeof data.short_url !== 'string') {
      throw new ProviderError('rejected', 'Razorpay didn\'t return a payment link.', data);
    }
    return {
      providerRef: data.id,
      paymentUrl: data.short_url,
      qrPayload: null,
      expiresAt: typeof data.expire_by === 'number' && data.expire_by > 0 ? new Date(data.expire_by * 1000) : expiresAt,
    };
  },

  async lookup(config, linkId, http = fetch) {
    const data = await call(http, config, 'GET', `/v1/payment_links/${encodeURIComponent(linkId)}`);
    const word = typeof data.status === 'string' ? data.status : 'unknown';
    const payments = Array.isArray(data.payments) ? data.payments as LinkPayment[] : [];
    const captured = payments.find(p => p.status === 'captured' && typeof p.payment_id === 'string');
    const paid = data.amount_paid;
    return {
      status: STATUSES[word] ?? 'pending',
      amountMinor: typeof paid === 'number' && Number.isSafeInteger(paid) && word === 'paid' ? BigInt(paid) : null,
      transactionId: (captured?.payment_id as string | undefined) ?? null,
      providerStatus: word,
      raw: { id: data.id, status: word, amount: data.amount, amount_paid: paid, currency: data.currency, payment_id: captured?.payment_id ?? null },
    };
  },

  async refund(config, refund, http = fetch) {
    await call(http, config, 'POST', `/v1/payments/${encodeURIComponent(refund.transactionId)}/refund`, refund.amountMinor === undefined ? {} : { amount: paise(refund.amountMinor) });
  },
};
