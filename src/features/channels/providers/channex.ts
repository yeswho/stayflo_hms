import type { ChannelCatalog, ChannelConfig, ChannelProvider, Http, PartnerProperty } from './types';
import { ChannelError } from './types';

// Channex API v1 (ADR-030; Unit 9.1). JSON:API responses; the key goes in the `user-api-key` header, raw.
// Staging and production differ only by host. Unit 9.1 reads the property, its room types and its rate
// plans; ARI and bookings come in Units 9.3–9.4.
// https://docs.channex.io/api-v.1-documentation/api-reference

const HOST = { test: 'https://staging.channex.io', live: 'https://app.channex.io' } as const;
const TIMEOUT_MS = 15_000;
/** Channex's largest page. */
const PAGE_LIMIT = 100;
/** A property with more pages than this is refused rather than read forever. */
const MAX_PAGES = 20;

type Resource<A> = { id: string; type: string; attributes: A; relationships?: Record<string, { data: { id: string; type: string } | null }> };
type Page<A> = { data: Resource<A>[]; meta?: { page?: number; total?: number; limit?: number } };

type PropertyAttributes = { title?: string; currency?: string | null; timezone?: string | null };
type RoomTypeAttributes = { title?: string; default_occupancy?: number | null; occ_adults?: number | null; count_of_rooms?: number | null };
type RatePlanAttributes = { title?: string; currency?: string | null; options?: Array<{ occupancy?: number | null }> };

const REASON_BY_STATUS: Record<number, ConstructorParameters<typeof ChannelError>[0]> = {
  401: 'unauthorized',
  403: 'unauthorized',
  404: 'not_found',
  429: 'rate_limited',
};

async function get<T>(config: ChannelConfig, path: string, http: Http): Promise<T> {
  const url = `${config.testMode ? HOST.test : HOST.live}/api/v1${path}`;
  let response: Response;
  try {
    response = await http(url, {
      method: 'GET',
      headers: { 'user-api-key': config.apiKey, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ChannelError('unavailable', 'Channex could not be reached.', error instanceof Error ? error.message : error);
  }
  const body = await response.json().catch(() => null) as { errors?: { code?: string; title?: string } } | null;
  if (!response.ok) {
    const reason = REASON_BY_STATUS[response.status] ?? (response.status >= 500 ? 'unavailable' : 'rejected');
    throw new ChannelError(reason, body?.errors?.title ?? `Channex answered ${response.status}.`, body?.errors);
  }
  if (!body) {
    throw new ChannelError('unavailable', 'Channex sent an unreadable answer.');
  }
  return body as T;
}

/** Every page of a filtered collection, in order. */
async function all<A>(config: ChannelConfig, collection: string, http: Http): Promise<Resource<A>[]> {
  const rows: Resource<A>[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = new URLSearchParams({
      'filter[property_id]': config.partnerPropertyId,
      'pagination[page]': String(page),
      'pagination[limit]': String(PAGE_LIMIT),
    });
    const body = await get<Page<A>>(config, `/${collection}?${query}`, http);
    rows.push(...body.data);
    const total = body.meta?.total ?? rows.length;
    if (body.data.length < PAGE_LIMIT || rows.length >= total) {
      return rows;
    }
  }
  throw new ChannelError('rejected', `The Channex property has more than ${MAX_PAGES * PAGE_LIMIT} ${collection}.`);
}

const belongsTo = (resource: Resource<unknown>, propertyId: string) => {
  const owner = resource.relationships?.property?.data?.id;
  return owner === undefined || owner === propertyId;
};

export const channex: ChannelProvider = {
  name: 'channex',
  live: true,

  async checkConnection(config: ChannelConfig, http: Http = fetch): Promise<PartnerProperty> {
    const body = await get<{ data: Resource<PropertyAttributes> }>(config, `/properties/${encodeURIComponent(config.partnerPropertyId)}`, http);
    const attributes = body.data.attributes;
    return { name: attributes.title ?? config.partnerPropertyId, currency: attributes.currency ?? null, timezone: attributes.timezone ?? null };
  },

  async listCatalog(config: ChannelConfig, http: Http = fetch): Promise<ChannelCatalog> {
    const roomTypes = (await all<RoomTypeAttributes>(config, 'room_types', http)).filter(room => belongsTo(room, config.partnerPropertyId));
    const ratePlans = (await all<RatePlanAttributes>(config, 'rate_plans', http)).filter(rate => belongsTo(rate, config.partnerPropertyId));
    const roomCodes = new Set(roomTypes.map(room => room.id));
    return {
      rooms: roomTypes.map(room => ({
        code: room.id,
        name: room.attributes.title ?? room.id,
        occupancy: room.attributes.default_occupancy ?? room.attributes.occ_adults ?? null,
        rooms: room.attributes.count_of_rooms ?? null,
      })),
      rates: ratePlans
        .map(rate => ({ rate, roomCode: rate.relationships?.room_type?.data?.id }))
        .filter((entry): entry is { rate: Resource<RatePlanAttributes>; roomCode: string } => Boolean(entry.roomCode && roomCodes.has(entry.roomCode)))
        .map(({ rate, roomCode }) => ({
          code: rate.id,
          name: rate.attributes.title ?? rate.id,
          roomCode,
          currency: rate.attributes.currency ?? null,
          occupancies: [...new Set((rate.attributes.options ?? []).map(option => option.occupancy).filter((n): n is number => typeof n === 'number'))].sort((a, b) => a - b),
        })),
    };
  },
};
