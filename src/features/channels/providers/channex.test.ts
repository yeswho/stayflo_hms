import type { Http } from './types';
import { describe, expect, it, vi } from 'vitest';
import { channex } from './channex';
import { fake } from './fake';
import { ChannelError } from './types';

// The Channex adapter against a mocked HTTP layer (Units 9.1–9.3): hosts, the key header, JSON:API mapping,
// paging, every failure and the ARI push bodies; and the fake channel's scripted failures.

const PROPERTY = '716305c4-561a-4561-a187-7f5b8aeb5920';
const test = { apiKey: 'test_channex_key_0001', testMode: true, partnerPropertyId: PROPERTY };
const live = { ...test, apiKey: 'live_channex_key_0001', testMode: false };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const reply = (status: number, body: unknown) => vi.fn<Http>().mockResolvedValue(json(status, body));
const failure = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
};

const room = (id: string, title: string, occupancy: number) => ({ type: 'room_type', id, attributes: { id, title, default_occupancy: occupancy, occ_adults: occupancy, count_of_rooms: 5 }, relationships: { property: { data: { type: 'property', id: PROPERTY } } } });
const rate = (id: string, title: string, roomId: string, occupancies: number[], propertyId = PROPERTY) => ({
  type: 'rate_plan',
  id,
  attributes: { title, currency: 'NPR', sell_mode: 'per_room', rate_mode: 'manual', options: occupancies.map((occupancy, i) => ({ occupancy, is_primary: i === 0, rate: 0 })) },
  relationships: { room_type: { data: { type: 'room_type', id: roomId } }, property: { data: { type: 'property', id: propertyId } } },
});

describe('Channex adapter', () => {
  it('reads the property on staging with the raw key header', async () => {
    const http = reply(200, { data: { type: 'property', id: PROPERTY, attributes: { title: 'Hotel Pokhara', currency: 'NPR', timezone: 'Asia/Kathmandu' } } });

    expect(await channex.checkConnection(test, http)).toEqual({ name: 'Hotel Pokhara', currency: 'NPR', timezone: 'Asia/Kathmandu' });

    const [url, init] = http.mock.calls[0]!;

    expect(String(url)).toBe(`https://staging.channex.io/api/v1/properties/${PROPERTY}`);
    expect(init!.headers).toMatchObject({ 'user-api-key': 'test_channex_key_0001' });
    expect(init!.method).toBe('GET');
  });

  it('uses the production host outside test mode', async () => {
    const http = reply(200, { data: { type: 'property', id: PROPERTY, attributes: { title: 'x' } } });
    await channex.checkConnection(live, http);

    expect(String(http.mock.calls[0]![0])).toBe(`https://app.channex.io/api/v1/properties/${PROPERTY}`);
  });

  it.each([
    [401, { errors: { code: 'unauthorized', title: 'Unauthorized' } }, 'unauthorized'],
    [403, { errors: { code: 'forbidden', title: 'Forbidden' } }, 'unauthorized'],
    [404, { errors: { code: 'resource_not_found', title: 'Resource Not Found' } }, 'not_found'],
    [429, { errors: { code: 'http_too_many_requests', title: 'Too Many Requests' } }, 'rate_limited'],
    [422, { errors: { code: 'validation_error', title: 'Validation Error' } }, 'rejected'],
    [503, {}, 'unavailable'],
  ] as const)('maps HTTP %i to %s', async (status, body, reason) => {
    const error = await failure(channex.checkConnection(test, reply(status, body)));

    expect(error).toBeInstanceOf(ChannelError);
    expect((error as ChannelError).reason).toBe(reason);
  });

  it('treats a network failure or an unreadable answer as unavailable', async () => {
    const down = vi.fn<Http>().mockRejectedValue(new TypeError('fetch failed'));
    const garbled = vi.fn<Http>().mockResolvedValue(new Response('<html>', { status: 200 }));

    expect(await failure(channex.checkConnection(test, down))).toMatchObject({ reason: 'unavailable' });
    expect(await failure(channex.checkConnection(test, garbled))).toMatchObject({ reason: 'unavailable' });
  });

  it('reads the catalogue across pages, linking rates to their rooms', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => room(`room-${i}`, `Room ${i}`, 2));
    const http = vi.fn<Http>()
      .mockResolvedValueOnce(json(200, { data: page1, meta: { page: 1, limit: 100, total: 101 } }))
      .mockResolvedValueOnce(json(200, { data: [room('suite', 'Suite', 3)], meta: { page: 2, limit: 100, total: 101 } }))
      .mockResolvedValueOnce(json(200, {
        data: [
          rate('bar-suite', 'Best available', 'suite', [3, 2, 2]),
          rate('orphan', 'Rate of a room we did not get', 'gone', [2]),
          rate('other-property', 'Another property', 'suite', [2], 'someone-else'),
        ],
        meta: { page: 1, limit: 100, total: 3 },
      }));

    const catalog = await channex.listCatalog(test, http);

    const urls = http.mock.calls.map(([url]) => decodeURIComponent(String(url)));

    expect(urls[0]).toBe(`https://staging.channex.io/api/v1/room_types?filter[property_id]=${PROPERTY}&pagination[page]=1&pagination[limit]=100`);
    expect(urls[1]).toContain('pagination[page]=2');
    expect(urls[2]).toContain('/rate_plans?filter[property_id]=');
    expect(catalog.rooms).toHaveLength(101);
    expect(catalog.rooms.at(-1)).toEqual({ code: 'suite', name: 'Suite', occupancy: 3, rooms: 5 });
    expect(catalog.rates).toEqual([{ code: 'bar-suite', name: 'Best available', roomCode: 'suite', currency: 'NPR', occupancies: [2, 3] }]);
  });
});

describe('Channex ARI push (Unit 9.3)', () => {
  const batch = {
    currency: 'NPR',
    availability: [{ roomCode: 'room-a', dateFrom: '2026-12-07', dateTo: '2026-12-09', availability: 3 }],
    restrictions: [
      { rateCode: 'rate-a', dateFrom: '2026-12-07', dateTo: '2026-12-07', prices: [{ occupancy: 2, amountMinor: 11_557_50n }], minLos: null, maxLos: null, cta: false, ctd: false, stopSell: false },
      { rateCode: 'rate-b', dateFrom: '2026-12-08', dateTo: '2026-12-10', prices: [{ occupancy: 2, amountMinor: 20_000_00n }, { occupancy: 3, amountMinor: 22_000_05n }], minLos: 2, maxLos: 7, cta: true, ctd: false, stopSell: false },
      { rateCode: 'rate-c', dateFrom: '2026-12-08', dateTo: '2026-12-08', prices: [], minLos: null, maxLos: null, cta: false, ctd: false, stopSell: true },
    ],
  };
  const ok = { data: [{ id: 'task-1', type: 'task' }], meta: { message: 'Success', warnings: [] } };

  it('sends one availability call and one restrictions call, as date ranges with decimal-string prices', async () => {
    const http = vi.fn<Http>().mockResolvedValueOnce(json(200, ok)).mockResolvedValueOnce(json(200, ok));

    expect(await channex.pushAri(test, batch, http)).toEqual({ rejected: [] });
    expect(http).toHaveBeenCalledTimes(2);

    const [availabilityUrl, availability] = http.mock.calls[0] as [string, RequestInit];
    const [restrictionsUrl, restrictions] = http.mock.calls[1] as [string, RequestInit];

    expect(availabilityUrl).toBe('https://staging.channex.io/api/v1/availability');
    expect(availability).toMatchObject({ method: 'POST', headers: { 'user-api-key': test.apiKey, 'Content-Type': 'application/json' } });
    expect(JSON.parse(String(availability.body))).toEqual({ values: [{ property_id: PROPERTY, room_type_id: 'room-a', date_from: '2026-12-07', date_to: '2026-12-09', availability: 3 }] });
    expect(restrictionsUrl).toBe('https://staging.channex.io/api/v1/restrictions');
    expect(JSON.parse(String(restrictions.body))).toEqual({ values: [
      { property_id: PROPERTY, rate_plan_id: 'rate-a', date_from: '2026-12-07', date_to: '2026-12-07', rate: '11557.50', min_stay_arrival: 1, max_stay: 0, closed_to_arrival: false, closed_to_departure: false, stop_sell: false },
      { property_id: PROPERTY, rate_plan_id: 'rate-b', date_from: '2026-12-08', date_to: '2026-12-10', rates: [{ occupancy: 2, rate: '20000.00' }, { occupancy: 3, rate: '22000.05' }], min_stay_arrival: 2, max_stay: 7, closed_to_arrival: true, closed_to_departure: false, stop_sell: false },
      { property_id: PROPERTY, rate_plan_id: 'rate-c', date_from: '2026-12-08', date_to: '2026-12-08', min_stay_arrival: 1, max_stay: 0, closed_to_arrival: false, closed_to_departure: false, stop_sell: true },
    ] });
  });

  it('reads refused items from the warnings of a 200 answer, and skips an empty kind', async () => {
    const warned = { data: [], meta: { message: 'Success', warnings: [{ property_id: PROPERTY, rate_plan_id: 'rate-a', date_from: '2026-12-07', rate: '-2', warning: { rate: ['must be greater than 0'] } }] } };
    const http = vi.fn<Http>().mockResolvedValueOnce(json(200, warned));

    expect(await channex.pushAri(test, { ...batch, availability: [] }, http)).toEqual({ rejected: [{ code: 'rate-a', date: '2026-12-07', reason: 'rate: must be greater than 0' }] });
    expect(http).toHaveBeenCalledTimes(1);
  });

  it('throws on throttling, so the push retries with its rows kept', async () => {
    const error = await failure(channex.pushAri(test, batch, reply(429, { errors: { code: 'http_too_many_requests', title: 'Too Many Requests: retry after 30' } })));

    expect(error).toMatchObject({ reason: 'rate_limited' });
  });
});

describe('Channex bookings (Unit 9.4)', () => {
  const revision = (id: string) => ({ type: 'booking_revision', id, attributes: { booking_id: `b-${id}`, status: 'new' } });

  it('reads the unacknowledged feed oldest first, across pages, until a short page', async () => {
    const http = vi.fn<Http>()
      .mockResolvedValueOnce(json(200, { data: Array.from({ length: 100 }, (_, i) => revision(`r${i}`)) }))
      .mockResolvedValueOnce(json(200, { data: [revision('last')] }));
    const rows = await channex.fetchBookings(test, http);

    expect(rows).toHaveLength(101);
    expect(rows.at(-1)).toEqual({ id: 'last', attributes: { booking_id: 'b-last', status: 'new' } });

    const url = new URL(String(http.mock.calls[1]![0]));

    expect(url.pathname).toBe('/api/v1/booking_revisions/feed');
    expect(Object.fromEntries(url.searchParams)).toEqual({ 'filter[property_id]': PROPERTY, 'order[inserted_at]': 'asc', 'pagination[page]': '2', 'pagination[limit]': '100' });
  });

  it('acknowledges one revision with a POST', async () => {
    const http = reply(200, { meta: { message: 'Success' } });
    await channex.ackBooking(test, 'rev/1', http);
    const [url, init] = http.mock.calls[0]!;

    expect(String(url)).toBe('https://staging.channex.io/api/v1/booking_revisions/rev%2F1/ack');
    expect(init?.method).toBe('POST');
  });

  it('registers a booking webhook that sends IDs only, with the secret as a header', async () => {
    const http = reply(201, { data: { type: 'webhook', id: 'hook-1' } });

    expect(await channex.registerWebhook(test, { callbackUrl: 'https://app.example/api/webhooks/channels/channex?o=org_a&c=1', secret: 's3cret' }, http)).toEqual({ id: 'hook-1' });

    const body = JSON.parse(String(http.mock.calls[0]![1]?.body));

    expect(body).toEqual({ webhook: { property_id: PROPERTY, callback_url: 'https://app.example/api/webhooks/channels/channex?o=org_a&c=1', event_mask: 'booking', headers: { 'x-stayflo-webhook-secret': 's3cret' }, request_params: {}, is_active: true, is_global: false, send_data: false } });
  });

  it('refuses a feed it can\'t read the way it refuses anything else', async () => {
    expect(await failure(channex.fetchBookings(test, reply(401, { errors: { title: 'Unauthorized' } })))).toMatchObject({ reason: 'unauthorized' });
  });
});

describe('fake channel', () => {
  it('connects with any ID and offers a fixed catalogue, in test mode only', async () => {
    const config = { apiKey: 'fake', testMode: true, partnerPropertyId: 'fake-demo' };

    expect(fake.live).toBe(false);
    expect(await fake.checkConnection(config)).toMatchObject({ name: 'Fake channel · fake-demo', currency: null });
    expect((await fake.listCatalog(config)).rates.map(r => r.code)).toEqual(['fake-dbl-bar', 'fake-dbl-nrf', 'fake-twn-bar', 'fake-ste-bar']);
  });

  it('fails the way its partner property ID asks', async () => {
    expect(await failure(fake.checkConnection({ apiKey: 'fake', testMode: true, partnerPropertyId: 'fake-unauthorized' }))).toMatchObject({ reason: 'unauthorized' });
    expect(await failure(fake.listCatalog({ apiKey: 'fake', testMode: true, partnerPropertyId: 'fake-not-found' }))).toMatchObject({ reason: 'not_found' });
  });
});
