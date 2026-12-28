// The channel-manager contract (ADR-030, ARCHITECTURE §7.5). An adapter only talks to its partner: no
// database. Units 9.1–9.2: the connection check and the catalogue read; 9.3: the ARI push; 9.4: the
// booking feed, its acknowledgement and the webhook that announces new revisions.

export type Http = typeof fetch;

/** Decrypted credentials, mode and the property's ID at the partner. */
export type ChannelConfig = { apiKey: string; testMode: boolean; partnerPropertyId: string };

/** The property as the partner knows it. `currency` and `timezone` are null when the partner doesn't say. */
export type PartnerProperty = { name: string; currency: string | null; timezone: string | null };

type CatalogRoom = { code: string; name: string; occupancy: number | null; rooms: number | null };
type CatalogRate = { code: string; name: string; roomCode: string; currency: string | null; occupancies: number[] };

/** What can be mapped (Unit 9.2): the partner's rooms, and its rates per room. */
export type ChannelCatalog = { rooms: CatalogRoom[]; rates: CatalogRate[] };

/** Rooms left for a channel room over a range of nights (`dateFrom`…`dateTo`, both included). */
export type AriAvailability = { roomCode: string; dateFrom: string; dateTo: string; availability: number };

/**
 * A channel rate over a range of nights: its price per number of guests in minor units, and its
 * restrictions. `prices` is empty when the rate is closed (`stopSell`), e.g. a paused connection or no price.
 */
export type AriRestriction = {
  rateCode: string;
  dateFrom: string;
  dateTo: string;
  prices: { occupancy: number; amountMinor: bigint }[];
  minLos: number | null;
  maxLos: number | null;
  cta: boolean;
  ctd: boolean;
  stopSell: boolean;
};

/** One push: everything a connection has to send now, in the property currency. */
export type AriBatch = { currency: string; availability: AriAvailability[]; restrictions: AriRestriction[] };

/** Items the partner refused (the rest were accepted): which channel code, from which night, and why. */
export type AriResult = { rejected: { code: string; date: string; reason: string }[] };

/**
 * One booking revision as the partner sent it: kept encrypted as received (it holds the guest's contact
 * details) and read with `parseRevision`. `id` is the revision's ID at the partner.
 */
export type RawRevision = { id: string; attributes: Record<string, unknown> };

/** Where the partner posts "a booking changed" for one connection, and the secret header it sends back. */
export type WebhookTarget = { callbackUrl: string; secret: string };

export type ChannelProvider = {
  name: 'channex' | 'fake';
  /** Whether a live (non-test) connection is allowed. */
  live: boolean;
  /** Reads the property at the partner: proves the key and the property ID work together. */
  checkConnection: (config: ChannelConfig, http?: Http) => Promise<PartnerProperty>;
  listCatalog: (config: ChannelConfig, http?: Http) => Promise<ChannelCatalog>;
  /**
   * Sends availability, rates and restrictions: at most one call per kind, within the partner's rate limit.
   * Throws a ChannelError when nothing was taken; refused items come back in the result.
   */
  pushAri: (config: ChannelConfig, batch: AriBatch, http?: Http) => Promise<AriResult>;
  /** Booking revisions not yet acknowledged, oldest first (at most a few hundred per call). */
  fetchBookings: (config: ChannelConfig, http?: Http) => Promise<RawRevision[]>;
  /** Tells the partner a revision is safely stored, so it stops offering it. */
  ackBooking: (config: ChannelConfig, revisionId: string, http?: Http) => Promise<void>;
  /** Asks the partner to call `target` when a booking of the property changes; returns its webhook ID. */
  registerWebhook: (config: ChannelConfig, target: WebhookTarget, http?: Http) => Promise<{ id: string }>;
};

export type ChannelErrorReason = 'unauthorized' | 'not_found' | 'rate_limited' | 'rejected' | 'unavailable';

/** A partner call that didn't work: a bad key, an unknown property, throttling, a refusal, or no answer. */
export class ChannelError extends Error {
  constructor(public readonly reason: ChannelErrorReason, message: string, public readonly detail?: unknown) {
    super(message);
    this.name = 'ChannelError';
  }
}
