import * as z from 'zod';
import { addDays } from '@/utils/BusinessDate';

// Nepal Rastra Bank's public forex API (Unit 11.4, ADR-036): `GET /api/forex/v1/rates?from&to&page&per_page`,
// one entry per published day with every currency's buy and sell in NPR per `unit` (INR per 100, JPY per
// 10). Read only by the worker, sending nothing but the dates. The fake answers fixed rates offline.

export type Http = typeof fetch;

/** One currency on one day, as NRB published it. */
type NrbQuote = { date: string; currency: string; unit: number; buy: string; sell: string };

export type NrbFeed = { name: 'nrb' | 'fake'; rates: (from: string, to: string) => Promise<NrbQuote[]> };

/** NRB wasn't reached, or answered something unreadable: the fetch is tried again. */
export class NrbUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NrbUnavailable';
  }
}

const TIMEOUT_MS = 20_000;
const PER_PAGE = 100;
const MAX_PAGES = 10;

const decimal = z.string().regex(/^\d{1,10}(?:\.\d{1,8})?$/);
const Reply = z.object({
  status: z.object({ code: z.number() }),
  data: z.object({
    payload: z.array(z.object({
      date: z.iso.date(),
      rates: z.array(z.object({
        currency: z.object({ iso3: z.string().regex(/^[A-Z]{3}$/), unit: z.number().int().positive() }),
        buy: decimal,
        sell: decimal,
      })),
    })),
  }),
  pagination: z.object({ page: z.number(), pages: z.number() }),
});

export function nrbFeed(baseUrl: string, http: Http = fetch): NrbFeed {
  return {
    name: 'nrb',
    async rates(from, to) {
      const quotes: NrbQuote[] = [];
      for (let page = 1; page <= MAX_PAGES; page++) {
        const query = new URLSearchParams({ from, to, page: String(page), per_page: String(PER_PAGE) });
        let body: unknown;
        try {
          const response = await http(`${baseUrl}/api/forex/v1/rates?${query}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          body = await response.json();
        } catch (error) {
          throw new NrbUnavailable(error instanceof Error ? error.message : String(error));
        }
        const reply = Reply.safeParse(body);
        if (!reply.success || reply.data.status.code !== 200) {
          throw new NrbUnavailable('NRB answered something unreadable');
        }
        for (const day of reply.data.data.payload) {
          for (const rate of day.rates) {
            quotes.push({ date: day.date, currency: rate.currency.iso3, unit: rate.currency.unit, buy: rate.buy, sell: rate.sell });
          }
        }
        if (reply.data.pagination.page >= reply.data.pagination.pages) {
          break;
        }
      }
      return quotes;
    },
  };
}

/** Fixed rates for every day asked, like NRB's own on 2026-12-01 (development and tests). */
export const fakeNrb: NrbFeed = {
  name: 'fake',
  async rates(from, to) {
    const quotes: NrbQuote[] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) {
      quotes.push(
        { date, currency: 'INR', unit: 100, buy: '160.00', sell: '160.15' },
        { date, currency: 'USD', unit: 1, buy: '133.00', sell: '133.60' },
        { date, currency: 'EUR', unit: 1, buy: '145.00', sell: '145.60' },
        { date, currency: 'JPY', unit: 10, buy: '9.23', sell: '9.26' },
      );
    }
    return quotes;
  },
};
