import type { CbmsDocument } from './payload';
import { describe, expect, it, vi } from 'vitest';
import { cbmsTarget } from '@/libs/CbmsEnv';
import { CbmsUnreachable, fakeCbms, irdCbms } from './client';
import { cbmsAmounts, cbmsDate, cbmsFiscalYear, cbmsOutcome, cbmsRequest, cbmsRetryDelayMs, replyCode, salesSplit } from './payload';

// IRD CBMS documents and replies (Unit 11.1, ADR-034). The field names and formats follow the community
// documentation of CBMS (see payload.ts); these tests pin the mapping so a correction is one deliberate change.

const totals = {
  netMinor: '500000',
  taxes: [
    { code: 'SC', name: 'Service charge', amountMinor: '50000', output: false },
    { code: 'VAT', name: 'VAT', amountMinor: '71500', output: true },
  ],
  taxableMinor: '550000',
  totalMinor: '621500',
  paidMinor: '0',
  balanceMinor: '621500',
};
const bill: CbmsDocument = {
  series: 'invoice',
  fiscalYear: '2083/84',
  number: '2083/84-000012',
  refNumber: null,
  reason: null,
  buyerName: 'Everest Treks',
  buyerPan: '600000001',
  sellerPan: '601234567',
  issuedBusinessDate: '2026-12-07',
  currency: 'NPR',
  totals,
};
const negate = (minor: string) => (-BigInt(minor)).toString();
const creditNote: CbmsDocument = {
  ...bill,
  series: 'credit_note',
  number: 'CN-2083/84-000003',
  refNumber: '2083/84-000012',
  reason: 'Billed the wrong company',
  totals: { ...totals, netMinor: negate(totals.netMinor), taxes: totals.taxes.map(t => ({ ...t, amountMinor: negate(t.amountMinor) })), taxableMinor: negate(totals.taxableMinor), totalMinor: negate(totals.totalMinor) },
};
const login = { username: 'hotel_pokhara', password: 'p@ss "word"' };
const at = { realtime: true, now: new Date('2026-12-07T06:00:00Z'), timeZone: 'Asia/Kathmandu' };

describe('CBMS payload', () => {
  it('writes the fiscal year and dates as IRD does', () => {
    expect(cbmsFiscalYear('2083/84')).toBe('2083.084');
    expect(cbmsFiscalYear('2099/00')).toBe('2099.000');
    expect(() => cbmsFiscalYear('2026-27')).toThrow(RangeError);
    expect(cbmsDate('2026-12-07')).toBe('2083.08.21');
    expect(cbmsDate('2026-07-17')).toBe('2083.04.01');
  });

  it('splits sales into taxable, VAT and exempt, with the document\'s sign', () => {
    expect(salesSplit(totals)).toEqual({ total: 621500n, taxable: 550000n, vat: 71500n, exempt: 0n });
    expect(salesSplit(creditNote.totals)).toEqual({ total: -621500n, taxable: -550000n, vat: -71500n, exempt: 0n });
    // No VAT: all exempt. An invoice from before Unit 8.1 marks VAT by its code alone
    expect(salesSplit({ ...totals, taxes: [], taxableMinor: '500000', totalMinor: '500000' })).toEqual({ total: 500000n, taxable: 0n, vat: 0n, exempt: 500000n });
    expect(salesSplit({ ...totals, taxes: [{ code: 'VAT', name: 'VAT', amountMinor: '13000' }], totalMinor: '113000' }).vat).toBe(13000n);
    expect(Object.fromEntries(Object.entries(cbmsAmounts(creditNote.totals, 'NPR')).map(([key, value]) => [key, value.text]))).toEqual({ total_sales: '6215.00', taxable_sales_vat: '5500.00', vat: '715.00', tax_exempted_sales: '0.00' });
  });

  it('posts a bill with every field CBMS reads, amounts as bare numbers', () => {
    const request = cbmsRequest(bill, login, at);

    expect(request.path).toBe('/api/bill');
    expect(request.username).toBe('hotel_pokhara');
    expect(request.body).toContain('"total_sales":6215.00,');
    expect(JSON.parse(request.body)).toEqual({
      username: 'hotel_pokhara',
      password: 'p@ss "word"',
      seller_pan: '601234567',
      buyer_pan: '600000001',
      buyer_name: 'Everest Treks',
      fiscal_year: '2083.084',
      invoice_number: '2083/84-000012',
      invoice_date: '2083.08.21',
      total_sales: 6215,
      taxable_sales_vat: 5500,
      vat: 715,
      tax_exempted_sales: 0,
      excisable_amount: 0,
      excise: 0,
      taxable_sales_hst: 0,
      hst: 0,
      amount_for_esf: 0,
      esf: 0,
      export_sales: 0,
      isrealtime: true,
      datetimeClient: '2026-12-07 11:45:00',
    });
  });

  it('posts a credit note as a return of its bill, amounts positive', () => {
    const request = cbmsRequest({ ...creditNote, buyerPan: null }, login, { ...at, realtime: false });
    const body = JSON.parse(request.body);

    expect(request.path).toBe('/api/billreturn');
    expect(body).toMatchObject({ buyer_pan: '', ref_invoice_number: '2083/84-000012', credit_note_number: 'CN-2083/84-000003', credit_note_date: '2083.08.21', reason_for_return: 'Billed the wrong company', total_sales: 6215, vat: 715, isrealtime: false });
    expect(body).not.toHaveProperty('invoice_number');
  });

  it('reads IRD\'s reply code however it comes', () => {
    expect(replyCode(200, '200')).toBe('200');
    expect(replyCode(200, ' "101"\n')).toBe('101');
    expect(replyCode(200, '102')).toBe('102');
    expect(replyCode(400, '{"message":"104"}')).toBe('104');
    expect(replyCode(200, '{"code":105}')).toBe('105');
    expect(replyCode(502, '<html>Bad gateway</html>')).toBe('http_502');
    expect(replyCode(200, '')).toBe('http_200');
  });

  it('decides what each reply means', () => {
    expect(cbmsOutcome('200', 'invoice')).toEqual({ kind: 'synced' });
    expect(cbmsOutcome('101', 'invoice')).toEqual({ kind: 'synced' });
    expect(cbmsOutcome('101', 'credit_note')).toEqual({ kind: 'failed', reason: 'no_original' });
    expect(cbmsOutcome('105', 'credit_note')).toEqual({ kind: 'failed', reason: 'no_original' });
    expect(cbmsOutcome('100', 'invoice')).toEqual({ kind: 'failed', reason: 'credentials' });
    expect(cbmsOutcome('104', 'invoice')).toEqual({ kind: 'failed', reason: 'invalid' });
    expect(cbmsOutcome('102', 'invoice')).toEqual({ kind: 'retry', reason: 'rejected' });
    expect(cbmsOutcome('103', 'invoice')).toEqual({ kind: 'retry', reason: 'rejected' });
    expect(cbmsOutcome('http_503', 'invoice')).toEqual({ kind: 'retry', reason: 'unreachable' });
    expect(cbmsOutcome('http_429', 'invoice')).toEqual({ kind: 'retry', reason: 'unreachable' });
    expect(cbmsOutcome('http_404', 'invoice')).toEqual({ kind: 'failed', reason: 'invalid' });
    expect(cbmsOutcome('http_200', 'invoice')).toEqual({ kind: 'retry', reason: 'rejected' });
  });

  it('waits longer after each failed attempt', () => {
    expect([1, 2, 3, 5, 9, 20].map(n => cbmsRetryDelayMs(n) / 60_000)).toEqual([1, 2, 5, 30, 480, 480]);
  });
});

describe('CBMS clients', () => {
  it('posts JSON to IRD and returns the reply untouched', async () => {
    const http = vi.fn(async () => new Response('200', { status: 200 }));
    const reply = await irdCbms('https://cbapi.ird.gov.np', http as unknown as typeof fetch).post({ path: '/api/bill', username: 'u', body: '{"a":1}' });

    expect(reply).toEqual({ status: 200, body: '200' });
    expect(http).toHaveBeenCalledWith('https://cbapi.ird.gov.np/api/bill', expect.objectContaining({ method: 'POST', body: '{"a":1}', headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }));
  });

  it('reports a network failure as unreachable', async () => {
    const http = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });

    await expect(irdCbms('https://cbapi.ird.gov.np', http as unknown as typeof fetch).post({ path: '/api/bill', username: 'u', body: '{}' })).rejects.toBeInstanceOf(CbmsUnreachable);
  });

  it('fakes IRD\'s answers by the login\'s username', async () => {
    const post = (username: string) => fakeCbms.post({ path: '/api/bill', username, body: '{}' });

    expect(await post('hotel')).toEqual({ status: 200, body: '200' });
    expect(await post('fake-100')).toEqual({ status: 200, body: '100' });
    await expect(post('fake-down')).rejects.toBeInstanceOf(CbmsUnreachable);
  });

  it('posts to IRD by default, and to the fake only outside production', () => {
    expect(cbmsTarget({})).toEqual({ kind: 'ird', baseUrl: 'https://cbapi.ird.gov.np' });
    expect(cbmsTarget({ CBMS_URL: 'https://cbms.example/' })).toEqual({ kind: 'ird', baseUrl: 'https://cbms.example' });
    expect(cbmsTarget({ CBMS_FAKE: '1', NODE_ENV: 'development' })).toEqual({ kind: 'fake' });
    expect(cbmsTarget({ CBMS_FAKE: '1', NODE_ENV: 'production' })).toEqual({ kind: 'ird', baseUrl: 'https://cbapi.ird.gov.np' });
  });
});
