import type { Http, LookupStatus, PaymentProvider, ProviderConfig } from './types';
import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { toDecimalString } from '@/utils/money';
import { ProviderError } from './types';

// Fonepay dynamic QR (FR-11.3, Unit 4.6). We ask Fonepay for a QR payload bound to our reference (PRN)
// and amount, show it on screen, and the guest scans it with any Fonepay-member bank app. Every request
// carries `dataValidation`: HMAC-SHA512 of its fields with the merchant's secret key. Fonepay's
// notifications carry `DV` the same way; we check it, but only the status check decides that money arrived.
// Fonepay merchant API, "Dynamic QR for third party".

const HOST = { test: 'https://dev-merchantapi.fonepay.com', live: 'https://merchantapi.fonepay.com' } as const;
const BASE = '/api/merchant/merchantDetailsForThirdParty';
const TIMEOUT_MS = 15_000;
/** A QR we asked for stays payable this long (Fonepay doesn't say). */
const EXPIRY_MINUTES = 15;

/** HMAC-SHA512 of `fields` joined by commas, as lowercase hex (Fonepay's `dataValidation` / `DV`). */
export function fonepaySignature(secretKey: string, fields: readonly string[]): string {
  return createHmac('sha512', secretKey).update(fields.join(','), 'utf8').digest('hex');
}

/** The fields of a Fonepay payment notification, in the order its `DV` signs them. */
export const NOTIFICATION_FIELDS = ['PRN', 'PID', 'PS', 'RC', 'UID', 'BC', 'INI', 'P_AMT', 'R_AMT'] as const;

/**
 * Whether a notification's `DV` is Fonepay's signature of its fields under this merchant's key. Constant
 * time; case-insensitive hex. A valid signature only means "Fonepay sent this": we still ask the status.
 */
export function verifyNotification(secretKey: string, params: Readonly<Record<string, string | undefined>>): boolean {
  const dv = params.DV?.trim().toLowerCase();
  if (!dv || !/^[0-9a-f]{128}$/.test(dv)) {
    return false;
  }
  const expected = Buffer.from(fonepaySignature(secretKey, NOTIFICATION_FIELDS.map(field => params[field] ?? '')), 'hex');
  return timingSafeEqual(expected, Buffer.from(dv, 'hex'));
}

const STATUSES: Record<string, LookupStatus> = { success: 'succeeded', failed: 'failed', pending: 'pending' };

/** Fonepay's remarks: short plain ASCII (bank apps show them; the signature covers them byte for byte). */
const remark = (text: string) => text.normalize('NFKD').replace(/[^\w .-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 25) || 'StayFlo';

function credentials(config: ProviderConfig) {
  const { merchantCode, username, password, secretKey } = config;
  if (!merchantCode || !username || !password || !secretKey) {
    throw new ProviderError('unauthorized', 'Fonepay credentials are incomplete.');
  }
  return { merchantCode, username, password, secretKey };
}

async function call(http: Http, config: ProviderConfig, path: string, body: object) {
  let response: Response;
  try {
    response = await http(`${config.testMode ? HOST.test : HOST.live}${BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    throw new ProviderError('unavailable', `Fonepay is unreachable: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (response.status === 401 || response.status === 403) {
    throw new ProviderError('unauthorized', 'Fonepay refused the credentials.', data);
  }
  if (response.status >= 500) {
    throw new ProviderError('unavailable', `Fonepay answered ${response.status}.`, data);
  }
  if (!response.ok || !data) {
    throw new ProviderError('rejected', `Fonepay rejected the request (${response.status}).`, data);
  }
  return data;
}

export const fonepay: PaymentProvider = {
  name: 'fonepay',
  currencies: ['NPR'],
  minimum: () => 100n,
  // The status check reports only success/failed/pending; the amount is fixed in the QR we asked for
  reportsAmount: false,
  defaultExpiryMinutes: EXPIRY_MINUTES,

  async initiate(config, request, http = fetch) {
    const c = credentials(config);
    // PRN: our reference, plain hex (the intent id without dashes)
    const prn = request.orderId.replaceAll('-', '');
    const amount = toDecimalString(request.amountMinor, request.currency);
    const remarks1 = remark(request.orderName);
    const remarks2 = remark(`Folio ${prn.slice(0, 8)}`);
    const data = await call(http, config, '/thirdPartyDynamicQrDownload', {
      amount,
      remarks1,
      remarks2,
      prn,
      merchantCode: c.merchantCode,
      dataValidation: fonepaySignature(c.secretKey, [amount, prn, c.merchantCode, remarks1, remarks2]),
      username: c.username,
      password: c.password,
    });
    if (data.success === false || typeof data.qrMessage !== 'string' || !data.qrMessage) {
      throw new ProviderError(data.statusCode === 401 ? 'unauthorized' : 'rejected', typeof data.message === 'string' ? `Fonepay: ${data.message}` : 'Fonepay gave no QR.', data);
    }
    return { providerRef: prn, paymentUrl: null, qrPayload: data.qrMessage, expiresAt: new Date(Date.now() + EXPIRY_MINUTES * 60_000) };
  },

  async lookup(config, prn, http = fetch) {
    const c = credentials(config);
    const data = await call(http, config, '/thirdPartyDynamicQrGetStatus', {
      prn,
      merchantCode: c.merchantCode,
      dataValidation: fonepaySignature(c.secretKey, [prn, c.merchantCode]),
      username: c.username,
      password: c.password,
    });
    const word = typeof data.paymentStatus === 'string' ? data.paymentStatus.toLowerCase() : null;
    if (!word || data.prn !== prn) {
      throw new ProviderError('unavailable', 'Fonepay gave no status for this reference.', data);
    }
    const trace = data.fonepayTraceId;
    return {
      status: STATUSES[word] ?? 'pending',
      amountMinor: null,
      transactionId: typeof trace === 'string' || typeof trace === 'number' ? String(trace) : null,
      providerStatus: word,
      raw: data,
    };
  },
  // No refund API for dynamic QR: refunds of Fonepay payments are recorded by hand
};
