import type { Http, LookupStatus, PaymentProvider, ProviderConfig } from './types';
import { ProviderError } from './types';

// Khalti ePayment (KPG-2; FR-11.2). Sandbox and live differ only by host. Amounts are paisa. The guest
// pays on Khalti's page (`payment_url`); Khalti then sends their browser to our return URL with `pidx`,
// which we never trust on its own: `lookup` is the only proof of payment.
// https://docs.khalti.com/khalti-epayment/

const HOST = { test: 'https://dev.khalti.com', live: 'https://khalti.com' } as const;
const TIMEOUT_MS = 15_000;

declare global {
  // Node 21+ (ES2026 lib); not yet in TypeScript's bundled lib. Merging into JSON needs an interface.
  // eslint-disable-next-line ts/consistent-type-definitions
  interface JSON {
    rawJSON: (text: string) => unknown;
  }
}

/** Paisa as a JSON number, written from the bigint's digits (no float on the way). */
const paisa = (minor: bigint) => JSON.rawJSON(minor.toString());

const host = (config: ProviderConfig) => (config.testMode ? HOST.test : HOST.live);

const STATUSES: Record<string, LookupStatus> = {
  'Completed': 'succeeded',
  'Pending': 'pending',
  'Initiated': 'pending',
  'Expired': 'expired',
  'User canceled': 'failed',
  'Refunded': 'refunded',
  'Partially Refunded': 'refunded',
};

async function call(http: Http, config: ProviderConfig, path: string, body: object) {
  let response: Response;
  try {
    response = await http(`${host(config)}${path}`, {
      method: 'POST',
      headers: { 'Authorization': `Key ${config.secretKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    throw new ProviderError('unavailable', `Khalti is unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  return { ok: response.ok, status: response.status, data };
}

function fail(status: number, data: Record<string, unknown> | null): never {
  if (status === 401 || status === 403) {
    throw new ProviderError('unauthorized', 'Khalti refused the secret key.', data);
  }
  if (status >= 500) {
    throw new ProviderError('unavailable', `Khalti answered ${status}.`, data);
  }
  throw new ProviderError('rejected', `Khalti rejected the request (${status}).`, data);
}

export const khalti: PaymentProvider = {
  name: 'khalti',
  currencies: ['NPR'],
  // Khalti's minimum is Rs 10
  minimum: () => 1000n,
  reportsAmount: true,
  defaultExpiryMinutes: 60,

  async initiate(config, request, http = fetch) {
    const { ok, status, data } = await call(http, config, '/api/v2/epayment/initiate/', {
      return_url: request.returnUrl,
      website_url: request.websiteUrl,
      amount: paisa(request.amountMinor),
      purchase_order_id: request.orderId,
      purchase_order_name: request.orderName,
    });
    if (!ok || typeof data?.pidx !== 'string' || typeof data.payment_url !== 'string') {
      fail(ok ? 502 : status, data);
    }
    const expires = typeof data.expires_at === 'string' ? new Date(data.expires_at) : null;
    return {
      providerRef: data.pidx,
      paymentUrl: data.payment_url,
      qrPayload: null,
      expiresAt: expires && !Number.isNaN(expires.getTime()) ? expires : new Date(Date.now() + 60 * 60_000),
    };
  },

  async lookup(config, pidx, http = fetch) {
    const { ok, status, data } = await call(http, config, '/api/v2/epayment/lookup/', { pidx });
    // Khalti answers some final states (expired, cancelled) with a 400 that still carries `status`
    const word = typeof data?.status === 'string' ? data.status : null;
    if (!word || (!ok && !(word in STATUSES))) {
      fail(ok ? 502 : status, data);
    }
    const total = data?.total_amount;
    return {
      status: STATUSES[word] ?? 'pending',
      amountMinor: typeof total === 'number' && Number.isSafeInteger(total) ? BigInt(total) : null,
      transactionId: typeof data?.transaction_id === 'string' && data.transaction_id ? data.transaction_id : null,
      providerStatus: word,
      raw: data,
    };
  },

  async refund(config, refund, http = fetch) {
    const { ok, status, data } = await call(
      http,
      config,
      `/api/merchant-transaction/${encodeURIComponent(refund.transactionId)}/refund/`,
      refund.amountMinor === undefined ? {} : { amount: paisa(refund.amountMinor) },
    );
    if (!ok) {
      fail(status, data);
    }
  },
};
