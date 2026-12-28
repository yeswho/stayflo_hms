import type { AriBatch, AriResult, ChannelCatalog, ChannelConfig, ChannelProvider, PartnerProperty } from './types';
import { ChannelError } from './types';

// A deterministic, in-memory channel manager (ADR-030) for tests, e2e and demos. Allowed in test mode
// only (`live: false`, and a DB check). A partner property ID naming a failure makes it fail that way,
// so the error paths can be shown without a real partner; `fake-rejects` accepts availability and refuses
// every rate. Pushed ARI is kept per partner property, night by night, like a channel would hold it, and
// the partner's limit of 10 calls a minute per endpoint is enforced.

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

/** What the fake channel holds for one partner property: availability and rates per code and night. */
type FakeState = {
  availability: Map<string, number>;
  restrictions: Map<string, Omit<AriBatch['restrictions'][number], 'rateCode' | 'dateFrom' | 'dateTo'>>;
  calls: { endpoint: 'availability' | 'restrictions'; at: number; items: number }[];
};
const states = new Map<string, FakeState>();
const RATE_LIMIT = 10;

/** The fake channel's copy of a partner property (tests read it; `${code}|${night}` keys). */
export function fakeChannelState(partnerPropertyId: string): FakeState {
  let state = states.get(partnerPropertyId);
  if (!state) {
    state = { availability: new Map(), restrictions: new Map(), calls: [] };
    states.set(partnerPropertyId, state);
  }
  return state;
}

/** Forgets everything a partner property was sent, as a channel that lost its data would. */
export function wipeFakeChannel(partnerPropertyId: string) {
  states.delete(partnerPropertyId);
}

function nights(from: string, to: string) {
  const out: string[] = [];
  for (let day = new Date(`${from}T00:00:00Z`); day <= new Date(`${to}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
    out.push(day.toISOString().slice(0, 10));
  }
  return out;
}

function record(state: FakeState, endpoint: 'availability' | 'restrictions', items: number) {
  const now = Date.now();
  if (state.calls.filter(c => c.endpoint === endpoint && now - c.at < 60_000).length >= RATE_LIMIT) {
    throw new ChannelError('rate_limited', 'The fake channel takes 10 calls a minute per endpoint.');
  }
  state.calls.push({ endpoint, at: now, items });
}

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

  async pushAri(config: ChannelConfig, batch: AriBatch): Promise<AriResult> {
    failIfAsked(config);
    const state = fakeChannelState(config.partnerPropertyId);
    const rejected: AriResult['rejected'] = [];
    if (batch.availability.length > 0) {
      record(state, 'availability', batch.availability.length);
      for (const item of batch.availability) {
        for (const night of nights(item.dateFrom, item.dateTo)) {
          state.availability.set(`${item.roomCode}|${night}`, item.availability);
        }
      }
    }
    if (batch.restrictions.length > 0) {
      record(state, 'restrictions', batch.restrictions.length);
      for (const { rateCode, dateFrom, dateTo, ...values } of batch.restrictions) {
        if (config.partnerPropertyId === 'fake-rejects') {
          rejected.push({ code: rateCode, date: dateFrom, reason: 'rate: The fake channel refuses every rate.' });
          continue;
        }
        for (const night of nights(dateFrom, dateTo)) {
          state.restrictions.set(`${rateCode}|${night}`, values);
        }
      }
    }
    return { rejected };
  },
};
