import type { AriBatch, AriResult, ChannelCatalog, ChannelConfig, ChannelProvider, Http, PartnerProperty, RawRevision, WebhookTarget } from './types';
import { toDecimalString } from '@/utils/money';
import { ChannelError } from './types';

// Channex API v1 (ADR-030; Units 9.1–9.3). JSON:API responses; the key goes in the `user-api-key` header,
// raw. Staging and production differ only by host. Reads the property, its room types and its rate plans,
// and pushes ARI: POST /availability and POST /restrictions, each with a `values` array of date ranges
// (10 calls a minute per property and endpoint). Channex answers 200 even when it refuses some items, and
// lists them in `meta.warnings`. Prices go as decimal strings ("2500.00"), never floats. Bookings (9.4):
// the feed of unacknowledged revisions (GET /booking_revisions/feed, oldest first), the ack (POST
// /booking_revisions/:id/ack, required for certification), and a property webhook on `booking` events that
// carries only IDs and a secret header of ours (send_data false): StayFlo then reads the feed.
// https://docs.channex.io/api-v.1-documentation/api-reference
// https://docs.channex.io/api-v.1-documentation/ari

const HOST = { test: 'https://staging.channex.io', live: 'https://app.channex.io' } as const;
const TIMEOUT_MS = 15_000;
/** Channex's largest page. */
const PAGE_LIMIT = 100;
/** A property with more pages than this is refused rather than read forever. */
const MAX_PAGES = 20;
/** Feed pages read per pull; the rest come with the next pull. */
const FEED_PAGES = 5;
/** The header Channex sends back on our webhook: the connection's own secret. */
export const WEBHOOK_SECRET_HEADER = 'x-stayflo-webhook-secret';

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

async function call<T>(config: ChannelConfig, path: string, http: Http, body?: unknown): Promise<T> {
  // A POST with an empty body (the ack) still sends JSON
  const url = `${config.testMode ? HOST.test : HOST.live}/api/v1${path}`;
  let response: Response;
  try {
    response = await http(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'user-api-key': config.apiKey, 'Accept': 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ChannelError('unavailable', 'Channex could not be reached.', error instanceof Error ? error.message : error);
  }
  const answer = await response.json().catch(() => null) as { errors?: { code?: string; title?: string } } | null;
  if (!response.ok) {
    const reason = REASON_BY_STATUS[response.status] ?? (response.status >= 500 ? 'unavailable' : 'rejected');
    throw new ChannelError(reason, answer?.errors?.title ?? `Channex answered ${response.status}.`, answer?.errors);
  }
  if (!answer) {
    throw new ChannelError('unavailable', 'Channex sent an unreadable answer.');
  }
  return answer as T;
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
    const body = await call<Page<A>>(config, `/${collection}?${query}`, http);
    rows.push(...body.data);
    const total = body.meta?.total ?? rows.length;
    if (body.data.length < PAGE_LIMIT || rows.length >= total) {
      return rows;
    }
  }
  throw new ChannelError('rejected', `The Channex property has more than ${MAX_PAGES * PAGE_LIMIT} ${collection}.`);
}

type Warning = { room_type_id?: string; rate_plan_id?: string; date?: string; date_from?: string; warning?: Record<string, string[] | string> };
type Accepted = { data?: unknown; meta?: { warnings?: Warning[] } };

/** A refused item as StayFlo shows it: the code, the first night, and the partner's words. */
const refusal = (warning: Warning) => ({
  code: warning.rate_plan_id ?? warning.room_type_id ?? '?',
  date: warning.date_from ?? warning.date ?? '?',
  reason: Object.entries(warning.warning ?? {}).map(([field, words]) => `${field}: ${Array.isArray(words) ? words.join(', ') : words}`).join('; ').slice(0, 300) || 'refused',
});

const belongsTo = (resource: Resource<unknown>, propertyId: string) => {
  const owner = resource.relationships?.property?.data?.id;
  return owner === undefined || owner === propertyId;
};

export const channex: ChannelProvider = {
  name: 'channex',
  live: true,

  async checkConnection(config: ChannelConfig, http: Http = fetch): Promise<PartnerProperty> {
    const body = await call<{ data: Resource<PropertyAttributes> }>(config, `/properties/${encodeURIComponent(config.partnerPropertyId)}`, http);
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

  async fetchBookings(config: ChannelConfig, http: Http = fetch): Promise<RawRevision[]> {
    const rows: RawRevision[] = [];
    for (let page = 1; page <= FEED_PAGES; page++) {
      const query = new URLSearchParams({
        'filter[property_id]': config.partnerPropertyId,
        'order[inserted_at]': 'asc',
        'pagination[page]': String(page),
        'pagination[limit]': String(PAGE_LIMIT),
      });
      const body = await call<Page<Record<string, unknown>>>(config, `/booking_revisions/feed?${query}`, http);
      rows.push(...body.data.map(item => ({ id: item.id, attributes: item.attributes })));
      if (body.data.length < PAGE_LIMIT) {
        break;
      }
    }
    return rows;
  },

  async ackBooking(config: ChannelConfig, revisionId: string, http: Http = fetch): Promise<void> {
    await call(config, `/booking_revisions/${encodeURIComponent(revisionId)}/ack`, http, {});
  },

  async registerWebhook(config: ChannelConfig, target: WebhookTarget, http: Http = fetch): Promise<{ id: string }> {
    const body = await call<{ data: { id: string } }>(config, '/webhooks', http, {
      webhook: {
        property_id: config.partnerPropertyId,
        callback_url: target.callbackUrl,
        event_mask: 'booking',
        headers: { [WEBHOOK_SECRET_HEADER]: target.secret },
        request_params: {},
        is_active: true,
        is_global: false,
        send_data: false,
      },
    });
    return { id: body.data.id };
  },

  async pushAri(config: ChannelConfig, batch: AriBatch, http: Http = fetch): Promise<AriResult> {
    const property_id = config.partnerPropertyId;
    const money = (minor: bigint) => toDecimalString(minor, batch.currency);
    const rejected: AriResult['rejected'] = [];
    if (batch.availability.length > 0) {
      const values = batch.availability.map(item => ({ property_id, room_type_id: item.roomCode, date_from: item.dateFrom, date_to: item.dateTo, availability: item.availability }));
      const answer = await call<Accepted>(config, '/availability', http, { values });
      rejected.push(...(answer.meta?.warnings ?? []).map(refusal));
    }
    if (batch.restrictions.length > 0) {
      const values = batch.restrictions.map(item => ({
        property_id,
        rate_plan_id: item.rateCode,
        date_from: item.dateFrom,
        date_to: item.dateTo,
        // One price, or one per number of guests for a multi-occupancy rate plan
        ...(item.prices.length === 1 ? { rate: money(item.prices[0]!.amountMinor) } : {}),
        ...(item.prices.length > 1 ? { rates: item.prices.map(price => ({ occupancy: price.occupancy, rate: money(price.amountMinor) })) } : {}),
        // Channex has no "none": a minimum of 1 night and a maximum of 0 mean no limit
        min_stay_arrival: item.minLos ?? 1,
        max_stay: item.maxLos ?? 0,
        closed_to_arrival: item.cta,
        closed_to_departure: item.ctd,
        stop_sell: item.stopSell,
      }));
      const answer = await call<Accepted>(config, '/restrictions', http, { values });
      rejected.push(...(answer.meta?.warnings ?? []).map(refusal));
    }
    return { rejected };
  },
};
