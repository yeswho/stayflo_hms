import type { Http } from './types';
import { describe, expect, it, vi } from 'vitest';
import { channex } from './channex';
import { fake } from './fake';
import { ChannelError } from './types';

// The Channex adapter against a mocked HTTP layer (Unit 9.1): hosts, the key header, JSON:API mapping,
// paging and every failure; and the fake channel's scripted failures.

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
