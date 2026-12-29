import type { Http } from './types';
import { describe, expect, it, vi } from 'vitest';
import { signStripeBody, verifyStripeSignature } from '@/utils/stripe';
import { stripe } from './stripe';
import { ProviderError } from './types';

// The Stripe Checkout adapter against a mocked HTTP layer (Unit 12.4): request shape, status mapping,
// refunds, the key's mode, failures, and the webhook signature.

const test = { secretKey: 'sk_test_51abc', webhookSecret: 'whsec_x', testMode: true };
const reply = (status: number, body: unknown) => vi.fn<Http>().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const sent = (http: ReturnType<typeof reply>) => {
  const [url, init] = http.mock.calls[0]!;
  return { url: String(url), init: init!, form: new URLSearchParams(String(init!.body ?? '')) };
};
const session = (extra: Record<string, unknown>) => ({ id: 'cs_test_1', object: 'checkout.session', amount_total: 12500, currency: 'usd', ...extra });

describe('Stripe adapter', () => {
  it('asks for a Checkout page for the exact amount, with our reference and an idempotency key', async () => {
    const http = reply(200, session({ url: 'https://checkout.stripe.com/c/pay/cs_test_1', expires_at: 1_800_000_000, status: 'open' }));
    const out = await stripe.initiate(test, { amountMinor: 12500n, currency: 'USD', orderId: 'intent-1', orderName: 'Lakeside · Asha', returnUrl: 'https://app/api/webhooks/stripe?o=org_1&i=intent-1', websiteUrl: 'https://app' }, http);

    const { url, init, form } = sent(http);

    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers).toMatchObject({ 'Authorization': 'Bearer sk_test_51abc', 'Idempotency-Key': 'intent-1', 'Stripe-Version': '2024-06-20' });
    expect(Object.fromEntries(form)).toMatchObject({
      'mode': 'payment',
      'client_reference_id': 'intent-1',
      'success_url': 'https://app/api/webhooks/stripe?o=org_1&i=intent-1',
      'cancel_url': 'https://app/api/webhooks/stripe?o=org_1&i=intent-1',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': '12500',
      'line_items[0][price_data][product_data][name]': 'Lakeside · Asha',
      'metadata[intent_id]': 'intent-1',
    });
    expect(out).toEqual({ providerRef: 'cs_test_1', paymentUrl: 'https://checkout.stripe.com/c/pay/cs_test_1', qrPayload: null, expiresAt: new Date(1_800_000_000_000) });
  });

  it('counts a session as paid only when complete and paid, with the payment intent as the transaction', async () => {
    const paid = await stripe.lookup(test, 'cs_test_1', reply(200, session({ status: 'complete', payment_status: 'paid', payment_intent: 'pi_123' })));

    expect(paid).toMatchObject({ status: 'succeeded', amountMinor: 12500n, transactionId: 'pi_123', providerStatus: 'complete/paid' });
    expect((await stripe.lookup(test, 'cs', reply(200, session({ status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_1' })))).status).toBe('pending');
    expect((await stripe.lookup(test, 'cs', reply(200, session({ status: 'open', payment_status: 'unpaid', payment_intent: null })))).status).toBe('pending');
    expect((await stripe.lookup(test, 'cs', reply(200, session({ status: 'expired', payment_status: 'unpaid', payment_intent: null })))).status).toBe('expired');
  });

  it('refunds against the payment intent, whole or in part', async () => {
    const http = reply(200, { id: 're_1', status: 'succeeded' });
    await stripe.refund!(test, { transactionId: 'pi_123', amountMinor: 5000n }, http);

    expect(sent(http).url).toBe('https://api.stripe.com/v1/refunds');
    expect(Object.fromEntries(sent(http).form)).toEqual({ payment_intent: 'pi_123', amount: '5000' });

    const whole = reply(200, { id: 're_2' });
    await stripe.refund!(test, { transactionId: 'pi_123' }, whole);

    expect(Object.fromEntries(sent(whole).form)).toEqual({ payment_intent: 'pi_123' });
  });

  it('refuses a key of the wrong mode before calling Stripe, and maps failures without the key', async () => {
    const http = reply(200, {});

    await expect(stripe.lookup({ ...test, testMode: false }, 'cs', http)).rejects.toMatchObject({ reason: 'unauthorized' });
    expect(http).not.toHaveBeenCalled();

    const refused = stripe.lookup(test, 'cs', reply(401, { error: { type: 'invalid_request_error', message: 'Invalid API Key provided: sk_test_***abc' } }));

    await expect(refused).rejects.toBeInstanceOf(ProviderError);
    await expect(stripe.lookup(test, 'cs', reply(401, {}))).rejects.toMatchObject({ reason: 'unauthorized', message: expect.not.stringContaining('sk_test') });
    await expect(stripe.lookup(test, 'cs', reply(500, {}))).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(stripe.lookup(test, 'cs', reply(429, {}))).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(stripe.initiate(test, { amountMinor: 1n, currency: 'USD', orderId: 'i', orderName: 'n', returnUrl: 'https://a', websiteUrl: 'https://a' }, reply(400, { error: { code: 'amount_too_small' } }))).rejects.toMatchObject({ reason: 'rejected' });
    await expect(stripe.lookup(test, 'cs', vi.fn<Http>().mockRejectedValue(new Error('ECONNRESET')))).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('declares its currencies and minimums; never NPR', () => {
    expect(stripe.currencies).toEqual(expect.arrayContaining(['USD', 'EUR', 'GBP', 'INR', 'JPY']));
    expect(stripe.currencies).not.toContain('NPR');
    expect(stripe.minimum('USD')).toBe(50n);
    expect(stripe.minimum('JPY')).toBe(50n);
  });

  it('verifies a webhook signature over the exact body, within five minutes', () => {
    const now = new Date('2026-12-29T10:00:00Z');
    const body = '{"id":"evt_1","type":"checkout.session.completed"}';
    const header = signStripeBody('whsec_x', body, now);

    expect(verifyStripeSignature('whsec_x', header, body, now)).toBe(true);
    expect(verifyStripeSignature('whsec_x', header, `${body} `, now)).toBe(false);
    expect(verifyStripeSignature('whsec_other', header, body, now)).toBe(false);
    expect(verifyStripeSignature('whsec_x', header, body, new Date(now.getTime() + 301_000))).toBe(false);
    expect(verifyStripeSignature('whsec_x', null, body, now)).toBe(false);
    expect(verifyStripeSignature('whsec_x', 't=abc,v1=zz', body, now)).toBe(false);
  });
});
