import { describe, expect, it } from 'vitest';
import { parseRevision } from './revision';

// Reading a Channex booking revision (Unit 9.4): per-night prices, spreading a total, masked cards, and
// what makes a revision unusable.

const base = {
  booking_id: 'b1',
  status: 'new',
  ota_name: 'Booking.com',
  ota_reservation_code: 'BDC-1',
  arrival_date: '2026-12-08',
  departure_date: '2026-12-10',
  amount: '11000.00',
  currency: 'NPR',
  ota_commission: 1650,
  payment_collect: 'ota',
  inserted_at: '2026-12-07T10:00:00.000000',
  customer: { name: ' Mira ', surname: 'Shah', mail: 'Mira@Example.com', phone: '9812345678', country: 'np' },
  guarantee: { card_type: 'visa', card_number: '411111******1111' },
  rooms: [{ booking_room_id: 'r1', room_type_id: 'dbl', rate_plan_id: 'bar', checkin_date: '2026-12-08', checkout_date: '2026-12-10', days: { '2026-12-08': '5000.00', '2026-12-09': '6000.00' }, occupancy: { adults: 2, children: 1 } }],
};
const read = (attributes: object, currency = 'NPR') => parseRevision({ id: 'rev-1', attributes: attributes as Record<string, unknown> }, currency);
const error = (attributes: object, currency = 'NPR') => {
  try {
    read(attributes, currency);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

describe('parseRevision', () => {
  it('reads a booking in StayFlo terms, keeping only the card\'s last four digits', () => {
    expect(read(base)).toEqual({
      revisionId: 'rev-1',
      bookingId: 'b1',
      kind: 'new',
      receivedAt: '2026-12-07T10:00:00.000000',
      otaName: 'Booking.com',
      otaCode: 'BDC-1',
      arrival: '2026-12-08',
      departure: '2026-12-10',
      currency: 'NPR',
      amountMinor: 11_000_00n,
      commissionMinor: 1_650_00n,
      paymentCollect: 'ota',
      guest: { firstName: 'Mira', lastName: 'Shah', email: 'mira@example.com', phone: '9812345678', country: 'NP' },
      notes: null,
      card: { type: 'visa', last4: '1111' },
      rooms: [{ key: 'r1', roomCode: 'dbl', rateCode: 'bar', arrival: '2026-12-08', departure: '2026-12-10', adults: 2, children: 1, nights: [{ night: '2026-12-08', amountMinor: 5_000_00n }, { night: '2026-12-09', amountMinor: 6_000_00n }] }],
    });
  });

  it('spreads a room\'s total over its nights when nightly prices are missing, the remainder on the first', () => {
    const rooms = [{ checkin_date: '2026-12-08', checkout_date: '2026-12-11', amount: '100.00' }, { checkin_date: '2026-12-08', checkout_date: '2026-12-09', is_cancelled: true }];
    const [room, ...rest] = read({ ...base, rooms }).rooms;

    expect(rest).toEqual([]);
    expect(room).toMatchObject({ key: '#1', roomCode: null, adults: 1 });
    expect(room!.nights.map(n => n.amountMinor)).toEqual([33_34n, 33_33n, 33_33n]);
  });

  it('names a nameless guest and calls the collector the property by default', () => {
    expect(read({ ...base, customer: null, payment_collect: null, guarantee: null, status: 'modified' })).toMatchObject({ kind: 'modify', guest: { firstName: 'OTA guest', lastName: '', email: null }, paymentCollect: 'property', card: null });
  });

  it('refuses another currency, a revision it can\'t read and a room with no nights', () => {
    expect(error(base, 'INR')).toBe('currency_mismatch: NPR');
    expect(error({ ...base, status: 'pending' })).toMatch(/^unreadable: status/);
    expect(error({ ...base, rooms: [{ checkin_date: '2026-12-08', checkout_date: '2026-12-08' }] })).toBe('unreadable: room 1 has no nights');
  });
});
