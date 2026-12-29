import { Buffer } from 'node:buffer';
import { createHmac, timingSafeEqual } from 'node:crypto';

// Stripe's wire format, shared by guest payments (features/payments, the hotel's own Stripe account) and
// StayFlo's subscription billing (features/platform, StayFlo's account) (Unit 12.4, ADR-040). Pure.

export const STRIPE_API = 'https://api.stripe.com';
/** Pinned so a change to the account's default API version can't reshape the responses we read. */
export const STRIPE_VERSION = '2024-06-20';
/** How old a webhook's timestamp may be (Stripe's own default), against replays. */
const TOLERANCE_SECONDS = 300;

type FormValue = string | number | bigint | boolean | null | undefined | FormValue[] | { [key: string]: FormValue };

/**
 * Stripe's form encoding: nested keys in brackets (`line_items[0][price_data][currency]`). Null and
 * undefined are left out; bigints are written from their digits, never through a float.
 */
export function stripeForm(values: Record<string, FormValue>): URLSearchParams {
  const form = new URLSearchParams();
  const add = (key: string, value: FormValue) => {
    if (value === null || value === undefined) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => add(`${key}[${index}]`, item));
    } else if (typeof value === 'object') {
      for (const [inner, item] of Object.entries(value)) {
        add(`${key}[${inner}]`, item);
      }
    } else {
      form.append(key, String(value));
    }
  };
  for (const [key, value] of Object.entries(values)) {
    add(key, value);
  }
  return form;
}

/**
 * Whether a `Stripe-Signature` header signs this exact body under the endpoint's secret: HMAC-SHA256 of
 * `<t>.<body>`, any `v1` matching in constant time, and `t` no more than five minutes from now.
 */
export function verifyStripeSignature(secret: string, header: string | null, body: string, now: Date = new Date()): boolean {
  if (!header || !secret) {
    return false;
  }
  const parts = header.split(',').map(part => part.trim().split('=') as [string, string | undefined]);
  const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
  const signatures = parts.filter(([key, value]) => key === 'v1' && value && /^[0-9a-f]{64}$/.test(value)).map(([, value]) => value!);
  if (!Number.isSafeInteger(timestamp) || signatures.length === 0 || Math.abs(now.getTime() / 1000 - timestamp) > TOLERANCE_SECONDS) {
    return false;
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest();
  return signatures.some(signature => timingSafeEqual(expected, Buffer.from(signature, 'hex')));
}

/** A `Stripe-Signature` header for a body (tests, and the fake webhook sender in development). */
export function signStripeBody(secret: string, body: string, now: Date = new Date()): string {
  const timestamp = Math.floor(now.getTime() / 1000);
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`, 'utf8').digest('hex')}`;
}
