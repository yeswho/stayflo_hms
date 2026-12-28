import type { ChannelCatalog, ChannelConfig, ChannelProvider, PartnerProperty } from './types';
import { ChannelError } from './types';

// A deterministic, in-memory channel manager (ADR-030) for tests, e2e and demos. Allowed in test mode
// only (`live: false`, and a DB check). A partner property ID naming a failure makes it fail that way,
// so the error paths can be shown without a real partner.

const FAILURES = { 'fake-unauthorized': 'unauthorized', 'fake-not-found': 'not_found', 'fake-unavailable': 'unavailable' } as const;

const CATALOG: ChannelCatalog = {
  rooms: [
    { code: 'fake-dbl', name: 'Double room', occupancy: 2, rooms: 10 },
    { code: 'fake-twn', name: 'Twin room', occupancy: 2, rooms: 8 },
    { code: 'fake-ste', name: 'Suite', occupancy: 3, rooms: 2 },
  ],
  rates: [
    { code: 'fake-dbl-bar', name: 'Best available', roomCode: 'fake-dbl', currency: null, occupancies: [1, 2] },
    { code: 'fake-dbl-nrf', name: 'Non-refundable', roomCode: 'fake-dbl', currency: null, occupancies: [2] },
    { code: 'fake-twn-bar', name: 'Best available', roomCode: 'fake-twn', currency: null, occupancies: [1, 2] },
    { code: 'fake-ste-bar', name: 'Best available', roomCode: 'fake-ste', currency: null, occupancies: [2, 3] },
  ],
};

function failIfAsked(config: ChannelConfig) {
  const reason = FAILURES[config.partnerPropertyId as keyof typeof FAILURES];
  if (reason) {
    throw new ChannelError(reason, `The fake channel was asked to fail with ${reason}.`);
  }
}

export const fake: ChannelProvider = {
  name: 'fake',
  live: false,

  async checkConnection(config: ChannelConfig): Promise<PartnerProperty> {
    failIfAsked(config);
    return { name: `Fake channel · ${config.partnerPropertyId}`, currency: null, timezone: null };
  },

  async listCatalog(config: ChannelConfig): Promise<ChannelCatalog> {
    failIfAsked(config);
    return structuredClone(CATALOG);
  },
};
