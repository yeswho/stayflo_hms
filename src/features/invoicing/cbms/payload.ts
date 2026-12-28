import type { CbmsReason, InvoiceTotals } from '../schema';
import { toDecimalString } from '@/utils/money';
import { adToBs } from '@/utils/nepali-date';

// IRD CBMS documents and replies (Unit 11.1, ADR-034). Pure: shared by the sync job and its tests.
//
// UNVERIFIED: IRD's own API document wasn't available. Field names, formats and reply codes follow the
// community documentation of CBMS (fields `seller_pan` … `isrealtime`; BS dates `2082.09.13`; fiscal year
// `2082.083`; codes 100–105). Check them against IRD's document or its test account before going live:
// everything that depends on them is in this file and cbms/client.ts.

/** The document as it was issued, with what CBMS needs from it. */
export type CbmsDocument = {
  series: 'invoice' | 'credit_note';
  /** `2082/83`. */
  fiscalYear: string;
  /** As printed: `2082/83-000123`, `CN-2082/83-000004`. */
  number: string;
  /** A credit note's invoice, as printed. */
  refNumber: string | null;
  reason: string | null;
  buyerName: string;
  buyerPan: string | null;
  sellerPan: string;
  /** AD `YYYY-MM-DD`: the business date it was issued on. */
  issuedBusinessDate: string;
  currency: string;
  totals: InvoiceTotals;
};

export type CbmsLogin = { username: string; password: string };

/** One request to CBMS: its path and its JSON body. */
export type CbmsRequest = { path: '/api/bill' | '/api/billreturn'; username: string; body: string };

/** `2082/83` → `2082.083`. */
export function cbmsFiscalYear(label: string): string {
  const match = /^(\d{4})\/(\d{2})$/.exec(label);
  if (!match) {
    throw new RangeError(`Not a Nepal fiscal year label: ${label}`);
  }
  return `${match[1]}.0${match[2]}`;
}

/** AD `2025-12-28` → BS `2082.09.13`. */
export function cbmsDate(ad: string): string {
  const bs = adToBs(ad);
  return `${bs.year}.${String(bs.month).padStart(2, '0')}.${String(bs.day).padStart(2, '0')}`;
}

/** An amount written into the JSON as a bare number, from minor units, with no floating point on the way. */
class Amount {
  constructor(readonly text: string) {}
}

/**
 * A document's sales split, in minor units with its sign (a credit note's are negative). VAT is the last
 * compound layer (`output`); what it's charged on is the taxable amount. A document without VAT is all
 * exempt sales. A document mixing VAT and exempt charges can't be split from its totals, so it counts as
 * all taxable: hotel charges in Nepal carry VAT. Shared with the sales register (Unit 11.1).
 */
export function salesSplit(totals: InvoiceTotals) {
  const total = BigInt(totals.totalMinor);
  const vat = totals.taxes.filter(tax => tax.output ?? tax.code === 'VAT').reduce((sum, tax) => sum + BigInt(tax.amountMinor), 0n);
  return vat === 0n
    ? { total, taxable: 0n, vat, exempt: total }
    : { total, taxable: total - vat, vat, exempt: 0n };
}

/** The split as CBMS asks for it: always positive, as IRD's sample return shows. */
export function cbmsAmounts(totals: InvoiceTotals, currency: string) {
  const split = salesSplit(totals);
  const money = (minor: bigint) => new Amount(toDecimalString(minor < 0n ? -minor : minor, currency));
  return { total_sales: money(split.total), taxable_sales_vat: money(split.taxable), vat: money(split.vat), tax_exempted_sales: money(split.exempt) };
}

/** Kathmandu wall-clock time of the post, `YYYY-MM-DD HH:mm:ss`. */
function clientTime(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(now);
}

/** A flat JSON object whose `Amount`s are written as bare numbers. */
function toJson(body: Record<string, string | boolean | Amount>): string {
  return `{${Object.entries(body).map(([key, value]) => `${JSON.stringify(key)}:${value instanceof Amount ? value.text : JSON.stringify(value)}`).join(',')}}`;
}

/** The request posting a document: a sales bill (`/api/bill`) or a sales return (`/api/billreturn`). */
export function cbmsRequest(doc: CbmsDocument, login: CbmsLogin, options: { realtime: boolean; now: Date; timeZone: string }): CbmsRequest {
  const amounts = cbmsAmounts(doc.totals, doc.currency);
  const zero = new Amount('0');
  const common = {
    username: login.username,
    password: login.password,
    seller_pan: doc.sellerPan,
    buyer_pan: doc.buyerPan ?? '',
    buyer_name: doc.buyerName,
    fiscal_year: cbmsFiscalYear(doc.fiscalYear),
  };
  const rest = {
    ...amounts,
    excisable_amount: zero,
    excise: zero,
    taxable_sales_hst: zero,
    hst: zero,
    amount_for_esf: zero,
    esf: zero,
    export_sales: zero,
    isrealtime: options.realtime,
    datetimeClient: clientTime(options.now, options.timeZone),
  };
  if (doc.series === 'invoice') {
    return { path: '/api/bill', username: login.username, body: toJson({ ...common, invoice_number: doc.number, invoice_date: cbmsDate(doc.issuedBusinessDate), ...rest }) };
  }
  return {
    path: '/api/billreturn',
    username: login.username,
    body: toJson({
      ...common,
      ref_invoice_number: doc.refNumber ?? '',
      credit_note_number: doc.number,
      credit_note_date: cbmsDate(doc.issuedBusinessDate),
      reason_for_return: doc.reason ?? '',
      ...rest,
    }),
  };
}

/**
 * IRD's reply code. CBMS answers a bare code (`200`), or JSON holding one (`200`, `{"message":"104"}`);
 * anything else is reported as `http_<status>`.
 */
export function replyCode(status: number, body: string): string {
  const text = body.trim();
  const code = (value: unknown) => (typeof value === 'number' || typeof value === 'string') && /^\d{3}$/.test(String(value).trim()) ? String(value).trim() : null;
  const bare = code(text.replace(/^"|"$/g, ''));
  if (bare) {
    return bare;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    const found = code(parsed) ?? (parsed && typeof parsed === 'object' ? code((parsed as Record<string, unknown>).message) ?? code((parsed as Record<string, unknown>).code) ?? code((parsed as Record<string, unknown>).status) : null);
    if (found) {
      return found;
    }
  } catch {}
  return `http_${status}`;
}

export type CbmsOutcome = { kind: 'synced' } | { kind: 'failed'; reason: CbmsReason } | { kind: 'retry'; reason: CbmsReason };

/**
 * What a reply means. 200 is saved; 101 on a bill means it was saved by an earlier attempt. 100 (login),
 * 104 (fields) and 105 (a return's bill isn't at IRD; 101 on a return is documented the same way) need a
 * person. 102, 103, a 5xx or a 429 are tried again; another 4xx needs a person.
 */
export function cbmsOutcome(code: string, series: 'invoice' | 'credit_note'): CbmsOutcome {
  switch (code) {
    case '200':
      return { kind: 'synced' };
    case '101':
      return series === 'invoice' ? { kind: 'synced' } : { kind: 'failed', reason: 'no_original' };
    case '100':
      return { kind: 'failed', reason: 'credentials' };
    case '104':
      return { kind: 'failed', reason: 'invalid' };
    case '105':
      return { kind: 'failed', reason: 'no_original' };
    case '102':
    case '103':
      return { kind: 'retry', reason: 'rejected' };
  }
  const status = Number.parseInt(code.replace(/^http_/, ''), 10);
  if (status === 429 || status >= 500) {
    return { kind: 'retry', reason: 'unreachable' };
  }
  return status >= 400 ? { kind: 'failed', reason: 'invalid' } : { kind: 'retry', reason: 'rejected' };
}

/** Attempts in one chain before a document is marked failed (about 28 hours of retries). */
export const CBMS_MAX_ATTEMPTS = 10;

/** The wait before attempt `attempts + 1`: 1, 2, 5, 10 and 30 minutes, then 1, 2, 4 and 8 hours. */
export function cbmsRetryDelayMs(attempts: number): number {
  const minutes = [1, 2, 5, 10, 30, 60, 120, 240, 480];
  return minutes[Math.min(Math.max(attempts, 1), minutes.length) - 1]! * 60_000;
}
