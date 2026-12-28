import { describe, expect, it } from 'vitest';
import { channelPrice, mappingProblems, mappingSummary } from './model';

// The channel price and the mapping rules (Unit 9.2), without a database.

describe('channelPrice', () => {
  it('adds the markup in minor units, rounding half away from zero', () => {
    expect(channelPrice(10_000n, 0)).toBe(10_000n);
    expect(channelPrice(10_000n, 1500)).toBe(11_500n);
    expect(channelPrice(333n, 1500)).toBe(383n); // 49.95 → 50
    expect(channelPrice(10n, 2500)).toBe(13n); // 2.5 → 3
    expect(channelPrice(10n, -2500)).toBe(7n); // −2.5 → −3
    expect(channelPrice(333n, -1250)).toBe(291n); // −41.625 → −42
    expect(channelPrice(9_999_999_999n, 10_000)).toBe(19_999_999_998n);
  });

  it('never sends a price below one minor unit', () => {
    expect(channelPrice(1n, -5000)).toBe(1n);
  });
});

describe('mappingProblems', () => {
  const catalog = {
    rooms: [{ code: 'dbl' }, { code: 'ste' }],
    rates: [
      { code: 'dbl-bar', roomCode: 'dbl', currency: 'NPR', occupancies: [1, 2] },
      { code: 'ste-bar', roomCode: 'ste', currency: 'INR', occupancies: [] },
    ],
  };
  const facts = {
    catalog,
    currency: 'NPR',
    roomTypes: [{ id: 'DLX', isActive: true, maxOccupancy: 2 }, { id: 'OLD', isActive: false, maxOccupancy: 2 }, { id: 'STE', isActive: true, maxOccupancy: 3 }],
    plans: [
      { id: 'BAR', isActive: true, parentId: null },
      { id: 'GONE', isActive: false, parentId: null },
      { id: 'NRF', isActive: true, parentId: 'BAR' },
      { id: 'ORPHAN', isActive: true, parentId: 'GONE' },
    ],
  };
  const rate = (channelRateCode: string, ratePlanId: string | null, occupancy = 2) => ({ channelRateCode, ratePlanId, occupancy, markupBps: 0, active: true });

  it('accepts a complete mapping, an empty one, and a derived plan of an active parent', () => {
    expect(mappingProblems({ rooms: [{ channelRoomCode: 'dbl', roomTypeId: 'DLX' }], rates: [rate('dbl-bar', 'NRF')] }, facts)).toEqual({});
    expect(mappingProblems({ rooms: [{ channelRoomCode: 'dbl', roomTypeId: null }], rates: [rate('dbl-bar', null)] }, facts)).toEqual({});
  });

  it('flags each problem on the field it concerns', () => {
    expect(mappingProblems({
      rooms: [{ channelRoomCode: 'dbl', roomTypeId: 'DLX' }, { channelRoomCode: 'ste', roomTypeId: 'DLX' }, { channelRoomCode: 'gone', roomTypeId: 'STE' }],
      rates: [rate('dbl-bar', 'ORPHAN', 3), rate('ste-bar', 'BAR'), rate('nope', 'BAR')],
    }, facts)).toEqual({
      'rooms.1.roomTypeId': ['room_type_twice'],
      'rooms.2.roomTypeId': ['unknown_code'],
      'rates.0.ratePlanId': ['parent_not_pushable'],
      'rates.0.occupancy': ['occupancy_not_offered'],
      'rates.1.ratePlanId': ['currency_mismatch'],
      'rates.2.ratePlanId': ['unknown_code'],
    });
  });

  it('refuses inactive room types and plans, rates of unmapped rooms, and too many guests', () => {
    expect(mappingProblems({ rooms: [{ channelRoomCode: 'dbl', roomTypeId: 'OLD' }, { channelRoomCode: 'ste', roomTypeId: null }], rates: [rate('dbl-bar', 'GONE'), rate('ste-bar', 'BAR')] }, facts)).toEqual({
      'rooms.0.roomTypeId': ['room_type_inactive'],
      'rates.0.ratePlanId': ['plan_inactive'],
      'rates.1.ratePlanId': ['room_unmapped'],
    });
    expect(mappingProblems({ rooms: [{ channelRoomCode: 'ste', roomTypeId: 'DLX' }], rates: [{ ...rate('ste-bar', 'BAR', 3) }] }, { ...facts, currency: 'INR' })).toEqual({
      'rates.0.occupancy': ['occupancy_too_high'],
    });
  });
});

describe('mappingSummary', () => {
  it('counts sold rates still on the channel, and broken mappings', () => {
    expect(mappingSummary({ catalog: { rates: [1, 2, 3] }, rooms: [{ broken: true }], rates: [{ broken: false, active: true }, { broken: false, active: false }, { broken: true, active: true }] }))
      .toEqual({ read: true, mapped: 1, total: 3, broken: 2 });
    expect(mappingSummary({ catalog: null, rooms: [], rates: [] })).toMatchObject({ read: false, total: 0 });
  });
});
