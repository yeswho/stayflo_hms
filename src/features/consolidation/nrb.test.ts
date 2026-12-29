import { describe, expect, it, vi } from 'vitest';
import { nrbFeed, NrbUnavailable } from './nrb';

// NRB's reply as its public API gives it (2026-12-01, trimmed to two currencies), over two pages.

const day = (date: string) => ({
  date,
  published_on: `${date} 00:00:47`,
  modified_on: `${date} 00:00:47`,
  rates: [
    { currency: { iso3: 'INR', name: 'Indian Rupee', unit: 100 }, buy: '160.00', sell: '160.15' },
    { currency: { iso3: 'JPY', name: 'Japanese Yen', unit: 10 }, buy: '9.23', sell: '9.26' },
  ],
});
const page = (n: number, pages: number, days: string[]) => ({
  status: { code: 200 },
  errors: { validation: null },
  params: { from: '2026-12-01', to: '2026-12-02', page: String(n), per_page: '100' },
  data: { payload: days.map(day) },
  pagination: { page: n, pages, per_page: 100, total: 2, links: { prev: null, next: null } },
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('Nepal Rastra Bank feed (Unit 11.4)', () => {
  it('reads every page of quotes, asking only for the dates', async () => {
    const http = vi.fn()
      .mockResolvedValueOnce(json(page(1, 2, ['2026-12-01'])))
      .mockResolvedValueOnce(json(page(2, 2, ['2026-12-02'])));

    const quotes = await nrbFeed('https://nrb.test', http).rates('2026-12-01', '2026-12-02');

    expect(quotes).toEqual([
      { date: '2026-12-01', currency: 'INR', unit: 100, buy: '160.00', sell: '160.15' },
      { date: '2026-12-01', currency: 'JPY', unit: 10, buy: '9.23', sell: '9.26' },
      { date: '2026-12-02', currency: 'INR', unit: 100, buy: '160.00', sell: '160.15' },
      { date: '2026-12-02', currency: 'JPY', unit: 10, buy: '9.23', sell: '9.26' },
    ]);
    expect(http.mock.calls.map(([url]) => url)).toEqual([
      'https://nrb.test/api/forex/v1/rates?from=2026-12-01&to=2026-12-02&page=1&per_page=100',
      'https://nrb.test/api/forex/v1/rates?from=2026-12-01&to=2026-12-02&page=2&per_page=100',
    ]);
  });

  it('counts an error, a timeout or an unreadable reply as NRB unavailable', async () => {
    await expect(nrbFeed('https://nrb.test', vi.fn().mockResolvedValue(json({}, 503))).rates('2026-12-01', '2026-12-01')).rejects.toBeInstanceOf(NrbUnavailable);
    await expect(nrbFeed('https://nrb.test', vi.fn().mockRejectedValue(new Error('timeout'))).rates('2026-12-01', '2026-12-01')).rejects.toBeInstanceOf(NrbUnavailable);
    await expect(nrbFeed('https://nrb.test', vi.fn().mockResolvedValue(json({ status: { code: 200 }, data: { payload: [{ date: 'x' }] } }))).rates('2026-12-01', '2026-12-01')).rejects.toBeInstanceOf(NrbUnavailable);
  });
});
