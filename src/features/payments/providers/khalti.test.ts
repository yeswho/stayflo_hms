import type { Http } from './types';
import { describe, expect, it, vi } from 'vitest';
import { khalti } from './khalti';
import { ProviderError } from './types';

// The Khalti adapter against a mocked HTTP layer (Unit 4.5): request shape, status mapping, failures.

const test = { secretKey: 'test_secret_key_x', testMode: true };
const live = { secretKey: 'live_secret_key_x', testMode: false };
const reply = (status: number, body: unknown) => vi.fn<Http>().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const sent = (http: ReturnType<typeof reply>) => {
  const [url, init] = http.mock.calls[0]!;
  return { url: String(url), init: init!, body: JSON.parse(String(init!.body)) };
};

describe('Khalti adapter', () => {
  it('initiates on the sandbox with the key, paisa and our order id', async () => {
    const http = reply(200, { pidx: 'bZQLD9wRVWo4CdESSfuSsB', payment_url: 'https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB', expires_at: '2026-12-09T13:00:00+05:45', expires_in: 1800 });
    const out = await khalti.initiate(test, { amountMinor: 124300n, currency: 'NPR', orderId: 'intent-1', orderName: 'POK-100001 window 1', returnUrl: 'https://app/cb', websiteUrl: 'https://app' }, http);

    const { url, init, body } = sent(http);

    expect(url).toBe('https://dev.khalti.com/api/v2/epayment/initiate/');
    expect(init.headers).toMatchObject({ Authorization: 'Key test_secret_key_x' });
    expect(String(init.body)).toContain('"amount":124300');
    expect(body).toEqual({ return_url: 'https://app/cb', website_url: 'https://app', amount: 124300, purchase_order_id: 'intent-1', purchase_order_name: 'POK-100001 window 1' });
    expect(out).toEqual({ providerRef: 'bZQLD9wRVWo4CdESSfuSsB', paymentUrl: 'https://test-pay.khalti.com/?pidx=bZQLD9wRVWo4CdESSfuSsB', qrPayload: null, expiresAt: new Date('2026-12-09T07:15:00Z') });
  });

  it('uses the live host outside test mode', async () => {
    const http = reply(200, { pidx: 'p', status: 'Pending', total_amount: 1000 });
    await khalti.lookup(live, 'p', http);

    expect(sent(http).url).toBe('https://khalti.com/api/v2/epayment/lookup/');
  });

  it('maps lookup statuses and keeps the paid amount', async () => {
    const completed = await khalti.lookup(test, 'p', reply(200, { pidx: 'p', total_amount: 124300, status: 'Completed', transaction_id: 'GFq9PFS7b2iYvL8Lir9oXe', fee: 0, refunded: false }));

    expect(completed).toMatchObject({ status: 'succeeded', amountMinor: 124300n, transactionId: 'GFq9PFS7b2iYvL8Lir9oXe', providerStatus: 'Completed' });

    for (const [word, status] of [['Pending', 'pending'], ['Initiated', 'pending'], ['User canceled', 'failed'], ['Refunded', 'refunded'], ['Partially Refunded', 'refunded']] as const) {
      expect((await khalti.lookup(test, 'p', reply(200, { pidx: 'p', total_amount: 1000, status: word, transaction_id: null }))).status).toBe(status);
    }

    // Final states can come back as 400 with a status
    expect(await khalti.lookup(test, 'p', reply(400, { pidx: 'p', total_amount: 1000, status: 'Expired', transaction_id: null }))).toMatchObject({ status: 'expired', transactionId: null });
  });

  it('turns failures into provider errors without leaking the key', async () => {
    const unauthorized = khalti.initiate(test, { amountMinor: 1000n, currency: 'NPR', orderId: 'i', orderName: 'n', returnUrl: 'u', websiteUrl: 'w' }, reply(401, { detail: 'Invalid token.', status_code: 401 }));

    await expect(unauthorized).rejects.toMatchObject({ reason: 'unauthorized' });
    await expect(unauthorized).rejects.not.toThrow(/test_secret/);
    await expect(khalti.lookup(test, 'p', reply(404, { detail: 'Not found.' }))).rejects.toMatchObject({ reason: 'rejected' });
    await expect(khalti.lookup(test, 'p', reply(503, {}))).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(khalti.lookup(test, 'p', vi.fn<Http>().mockRejectedValue(new TypeError('fetch failed')))).rejects.toBeInstanceOf(ProviderError);
    // A 200 without a status isn't taken as a payment
    await expect(khalti.lookup(test, 'p', reply(200, { pidx: 'p' }))).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('refunds whole or in part by transaction id', async () => {
    const whole = reply(200, { detail: 'Transaction refund successful.' });
    await khalti.refund!(test, { transactionId: 'GFq9PFS7b2iYvL8Lir9oXe' }, whole);

    expect(sent(whole)).toMatchObject({ url: 'https://dev.khalti.com/api/merchant-transaction/GFq9PFS7b2iYvL8Lir9oXe/refund/', body: {} });

    const part = reply(200, { detail: 'Transaction refund successful.' });
    await khalti.refund!(test, { transactionId: 't', amountMinor: 50000n }, part);

    expect(sent(part).body).toEqual({ amount: 50000 });
    await expect(khalti.refund!(test, { transactionId: 't' }, reply(400, { detail: 'Already refunded' }))).rejects.toMatchObject({ reason: 'rejected' });
  });
});
