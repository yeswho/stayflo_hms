import type { Http } from './types';
import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { razorpay, verifyRazorpaySignature } from './razorpay';
import { ProviderError } from './types';

// The Razorpay Payment Links adapter against a mocked HTTP layer (Unit 12.4): request shape, status
// mapping, refunds, the key's mode, failures, and the webhook signature.

const test = { keyId: 'rzp_test_abc', secretKey: 'secret_x', webhookSecret: 'hook_x', testMode: true };
const reply = (status: number, body: unknown) => vi.fn<Http>().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const sent = (http: ReturnType<typeof reply>) => {
  const [url, init] = http.mock.calls[0]!;
  return { url: String(url), init: init!, raw: String(init!.body ?? ''), body: init!.body ? JSON.parse(String(init!.body)) : null };
};

describe('Razorpay adapter', () => {
  it('creates a payment link in paise with our reference, quiet notifications and a GET callback', async () => {
    const http = reply(200, { id: 'plink_1', short_url: 'https://rzp.io/i/abc', expire_by: 1_800_000_000, status: 'created' });
    const out = await razorpay.initiate(test, { amountMinor: 450000n, currency: 'INR', orderId: 'intent-1', orderName: 'Goa · Priya', returnUrl: 'https://app/api/webhooks/razorpay?o=org_1&i=intent-1', websiteUrl: 'https://app' }, http);

    const { url, init, raw, body } = sent(http);

    expect(url).toBe('https://api.razorpay.com/v1/payment_links');
    expect(init.headers).toMatchObject({ Authorization: `Basic ${Buffer.from('rzp_test_abc:secret_x').toString('base64')}` });
    expect(raw).toContain('"amount":450000');
    expect(body).toMatchObject({ currency: 'INR', accept_partial: false, reference_id: 'intent-1', description: 'Goa · Priya', callback_url: 'https://app/api/webhooks/razorpay?o=org_1&i=intent-1', callback_method: 'get', notify: { sms: false, email: false }, reminder_enable: false });
    expect(out).toEqual({ providerRef: 'plink_1', paymentUrl: 'https://rzp.io/i/abc', qrPayload: null, expiresAt: new Date(1_800_000_000_000) });
  });

  it('maps link statuses and takes the captured payment as the transaction', async () => {
    const paid = await razorpay.lookup(test, 'plink_1', reply(200, { id: 'plink_1', status: 'paid', amount: 450000, amount_paid: 450000, payments: [{ payment_id: 'pay_failed', status: 'failed' }, { payment_id: 'pay_ok', status: 'captured' }] }));

    expect(paid).toMatchObject({ status: 'succeeded', amountMinor: 450000n, transactionId: 'pay_ok', providerStatus: 'paid' });
    expect((await razorpay.lookup(test, 'p', reply(200, { status: 'created', amount_paid: 0, payments: null }))).status).toBe('pending');
    expect((await razorpay.lookup(test, 'p', reply(200, { status: 'expired', amount_paid: 0 }))).status).toBe('expired');
    expect((await razorpay.lookup(test, 'p', reply(200, { status: 'cancelled', amount_paid: 0 }))).status).toBe('failed');
  });

  it('refunds a payment whole or in part', async () => {
    const http = reply(200, { id: 'rfnd_1' });
    await razorpay.refund!(test, { transactionId: 'pay_ok', amountMinor: 10000n }, http);

    expect(sent(http).url).toBe('https://api.razorpay.com/v1/payments/pay_ok/refund');
    expect(sent(http).raw).toBe('{"amount":10000}');
  });

  it('refuses a key of the wrong mode before calling, and maps failures', async () => {
    const http = reply(200, {});

    await expect(razorpay.lookup({ ...test, testMode: false }, 'p', http)).rejects.toMatchObject({ reason: 'unauthorized' });
    expect(http).not.toHaveBeenCalled();
    await expect(razorpay.lookup(test, 'p', reply(401, { error: { code: 'BAD_REQUEST_ERROR' } }))).rejects.toBeInstanceOf(ProviderError);
    await expect(razorpay.lookup(test, 'p', reply(502, {}))).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(razorpay.lookup(test, 'p', reply(400, { error: { code: 'BAD_REQUEST_ERROR' } }))).rejects.toMatchObject({ reason: 'rejected' });
  });

  it('takes INR only, from ₹1', () => {
    expect(razorpay.currencies).toEqual(['INR']);
    expect(razorpay.minimum('INR')).toBe(100n);
  });

  it('verifies the webhook signature over the exact body', () => {
    const body = '{"event":"payment_link.paid"}';
    const signature = createHmac('sha256', 'hook_x').update(body).digest('hex');

    expect(verifyRazorpaySignature('hook_x', signature, body)).toBe(true);
    expect(verifyRazorpaySignature('hook_x', signature, `${body}\n`)).toBe(false);
    expect(verifyRazorpaySignature('other', signature, body)).toBe(false);
    expect(verifyRazorpaySignature('hook_x', 'nothex', body)).toBe(false);
    expect(verifyRazorpaySignature('hook_x', null, body)).toBe(false);
  });
});
