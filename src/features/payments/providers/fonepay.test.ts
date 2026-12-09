import type { Http } from './types';
import { describe, expect, it, vi } from 'vitest';
import { fonepay, fonepaySignature, verifyNotification } from './fonepay';

// The Fonepay adapter against a mocked HTTP layer (Unit 4.6). The signature vectors were computed outside
// Node (Python hmac, SHA-512) so these tests pin the field order and encoding, not just our own code.

const KEY = 'fonepay_secret_123';
const PRN = '0d9f1c2e4b6a48c3a1e5f7d9b2c4e6f8';
const config = { secretKey: KEY, merchantCode: 'NBQM', username: 'stayflo_api', password: 'p4ss', testMode: true };
const reply = (status: number, body: unknown) => vi.fn<Http>().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const sent = (http: ReturnType<typeof reply>) => {
  const [url, init] = http.mock.calls[0]!;
  return { url: String(url), body: JSON.parse(String(init!.body)) };
};
const NOTIFICATION = { PRN, PID: '8213', PS: 'success', RC: 'successful', UID: 'UID77', BC: 'NIBL', INI: '9800000000', P_AMT: '1243.00', R_AMT: '1243.00' };
const NOTIFICATION_DV = '8be75065d5835a370eecc098a3d39e7dc12de3a56aa2e67f7010a21590a862a8380fe78b08aaafd9e859be20fa2a631b9864718405d1a843448d82842a0d90ab';

describe('Fonepay signatures (HMAC-SHA512)', () => {
  it('matches independently computed vectors', () => {
    expect(fonepaySignature(KEY, ['1243.00', PRN, 'NBQM', 'Pokhara Asha Gurung', 'Folio 0d9f1c2e'])).toBe('912628483b6db28d5ea366e71dfd97f84db9506c4992c62b948e0adb1169ed98ad41adeda62b31a3a3f0f255c72e6c2d00628d1b01544be09870db1d1b57be07');
    expect(fonepaySignature(KEY, [PRN, 'NBQM'])).toBe('dbc3b5d5d1d5b4dc65695dbb020d3868d34b4ff82cfd4dfde10e72afdee0cb41a533e37bb92e224a49708c584639800bf4a7c46e5408936c7a57fb347bd1ebc2');
  });

  it('accepts a genuine notification, in either hex case, and nothing else', () => {
    expect(verifyNotification(KEY, { ...NOTIFICATION, DV: NOTIFICATION_DV })).toBe(true);
    expect(verifyNotification(KEY, { ...NOTIFICATION, DV: NOTIFICATION_DV.toUpperCase() })).toBe(true);
    // Any field changed, another key, a missing or malformed DV
    expect(verifyNotification(KEY, { ...NOTIFICATION, P_AMT: '12.00', DV: NOTIFICATION_DV })).toBe(false);
    expect(verifyNotification('other_secret', { ...NOTIFICATION, DV: NOTIFICATION_DV })).toBe(false);
    expect(verifyNotification(KEY, NOTIFICATION)).toBe(false);
    expect(verifyNotification(KEY, { ...NOTIFICATION, DV: 'abc' })).toBe(false);
  });
});

describe('Fonepay adapter', () => {
  it('asks for a dynamic QR with the signed amount, PRN and remarks', async () => {
    const http = reply(200, { message: 'successfull', qrMessage: '00020101021226...6304ABCD', status: 'CREATED', statusCode: 201, success: true, thirdpartyQrWebSocketUrl: 'wss://x' });
    const out = await fonepay.initiate(config, { amountMinor: 124300n, currency: 'NPR', orderId: '0d9f1c2e-4b6a-48c3-a1e5-f7d9b2c4e6f8', orderName: 'Pokhara · Asha Gurung', returnUrl: 'u', websiteUrl: 'w' }, http);

    const { url, body } = sent(http);

    expect(url).toBe('https://dev-merchantapi.fonepay.com/api/merchant/merchantDetailsForThirdParty/thirdPartyDynamicQrDownload');
    expect(body).toEqual({
      amount: '1243.00',
      remarks1: 'Pokhara Asha Gurung',
      remarks2: 'Folio 0d9f1c2e',
      prn: PRN,
      merchantCode: 'NBQM',
      dataValidation: '912628483b6db28d5ea366e71dfd97f84db9506c4992c62b948e0adb1169ed98ad41adeda62b31a3a3f0f255c72e6c2d00628d1b01544be09870db1d1b57be07',
      username: 'stayflo_api',
      password: 'p4ss',
    });
    expect(out).toMatchObject({ providerRef: PRN, paymentUrl: null, qrPayload: '00020101021226...6304ABCD' });
    expect(out.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('checks status with its own signature and maps it; the live host outside test mode', async () => {
    const http = reply(200, { fonepayTraceId: 991, merchantCode: 'NBQM', paymentStatus: 'success', prn: PRN });

    expect(await fonepay.lookup(config, PRN, http)).toMatchObject({ status: 'succeeded', amountMinor: null, transactionId: '991', providerStatus: 'success' });
    expect(sent(http).body).toMatchObject({ prn: PRN, merchantCode: 'NBQM', dataValidation: 'dbc3b5d5d1d5b4dc65695dbb020d3868d34b4ff82cfd4dfde10e72afdee0cb41a533e37bb92e224a49708c584639800bf4a7c46e5408936c7a57fb347bd1ebc2' });

    for (const [word, status] of [['failed', 'failed'], ['pending', 'pending'], ['PENDING', 'pending'], ['unknown', 'pending']] as const) {
      expect((await fonepay.lookup(config, PRN, reply(200, { paymentStatus: word, prn: PRN }))).status).toBe(status);
    }
    const live = reply(200, { paymentStatus: 'pending', prn: PRN });
    await fonepay.lookup({ ...config, testMode: false }, PRN, live);

    expect(sent(live).url).toBe('https://merchantapi.fonepay.com/api/merchant/merchantDetailsForThirdParty/thirdPartyDynamicQrGetStatus');
  });

  it('refuses incomplete credentials, a status for another PRN, and failed requests', async () => {
    await expect(fonepay.lookup({ secretKey: KEY, testMode: true }, PRN, reply(200, {}))).rejects.toMatchObject({ reason: 'unauthorized' });
    await expect(fonepay.lookup(config, PRN, reply(200, { paymentStatus: 'success', prn: 'other' }))).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(fonepay.initiate(config, { amountMinor: 1000n, currency: 'NPR', orderId: 'i', orderName: 'n', returnUrl: 'u', websiteUrl: 'w' }, reply(200, { success: false, message: 'Invalid data validation', statusCode: 400 }))).rejects.toMatchObject({ reason: 'rejected' });
    await expect(fonepay.lookup(config, PRN, reply(401, {}))).rejects.toMatchObject({ reason: 'unauthorized' });
    await expect(fonepay.lookup(config, PRN, reply(502, {}))).rejects.toMatchObject({ reason: 'unavailable' });
    expect(fonepay.refund).toBeUndefined();
  });
});
