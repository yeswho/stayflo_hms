// The channel-manager contract (ADR-030, ARCHITECTURE §7.5). An adapter only talks to its partner: no
// database. Unit 9.1 needs the connection check and the catalogue read; ARI push (9.3) and bookings
// (9.4) extend this type when they are built.

export type Http = typeof fetch;

/** Decrypted credentials, mode and the property's ID at the partner. */
export type ChannelConfig = { apiKey: string; testMode: boolean; partnerPropertyId: string };

/** The property as the partner knows it. `currency` and `timezone` are null when the partner doesn't say. */
export type PartnerProperty = { name: string; currency: string | null; timezone: string | null };

type CatalogRoom = { code: string; name: string; occupancy: number | null; rooms: number | null };
type CatalogRate = { code: string; name: string; roomCode: string; currency: string | null; occupancies: number[] };

/** What can be mapped (Unit 9.2): the partner's rooms, and its rates per room. */
export type ChannelCatalog = { rooms: CatalogRoom[]; rates: CatalogRate[] };

export type ChannelProvider = {
  name: 'channex' | 'fake';
  /** Whether a live (non-test) connection is allowed. */
  live: boolean;
  /** Reads the property at the partner: proves the key and the property ID work together. */
  checkConnection: (config: ChannelConfig, http?: Http) => Promise<PartnerProperty>;
  listCatalog: (config: ChannelConfig, http?: Http) => Promise<ChannelCatalog>;
};

export type ChannelErrorReason = 'unauthorized' | 'not_found' | 'rate_limited' | 'rejected' | 'unavailable';

/** A partner call that didn't work: a bad key, an unknown property, throttling, a refusal, or no answer. */
export class ChannelError extends Error {
  constructor(public readonly reason: ChannelErrorReason, message: string, public readonly detail?: unknown) {
    super(message);
    this.name = 'ChannelError';
  }
}
