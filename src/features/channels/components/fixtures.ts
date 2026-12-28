import type { ChannelBookingQueue, ChannelBookingRow, ReservationChannel } from '../queries';

// Sample OTA bookings for the queue's UI tests (Unit 9.4).

const bookingRow = (extra: Partial<ChannelBookingRow> = {}): ChannelBookingRow => ({
  id: '00000000-0000-4000-8000-0000000000b1',
  connectionId: '00000000-0000-4000-8000-0000000000c1',
  bookingId: 'b1',
  kind: 'new',
  otaName: 'Booking.com',
  otaCode: '4012-558-221',
  guestName: 'Mira Shah',
  arrival: '2026-12-12',
  departure: '2026-12-15',
  rooms: 1,
  amount: '16500.00',
  currency: 'NPR',
  receivedAt: '2026-12-07T08:14:00Z',
  status: 'needs_attention',
  reason: 'sold_out',
  resolution: null,
  reservations: [],
  ...extra,
});

export const bookingQueue = (extra: Partial<ChannelBookingQueue> = {}): ChannelBookingQueue => ({
  connected: true,
  attention: [
    bookingRow(),
    bookingRow({ id: '00000000-0000-4000-8000-0000000000b2', bookingId: 'b2', otaName: 'Agoda', otaCode: '1180442', guestName: 'Daniel Okafor', arrival: '2026-12-20', departure: '2026-12-22', rooms: 2, amount: '24000.00', reason: 'unmapped_room', receivedAt: '2026-12-07T09:02:00Z' }),
  ],
  recent: [
    bookingRow({ id: '00000000-0000-4000-8000-0000000000b3', bookingId: 'b3', otaName: 'Expedia', otaCode: '72215590', guestName: 'Priya Rai', status: 'applied', reason: null, kind: 'modify', reservations: [{ id: '00000000-0000-4000-8000-0000000000e1', confirmationNo: 'PKR-26-00412', status: 'confirmed' }] }),
    bookingRow({ id: '00000000-0000-4000-8000-0000000000b4', bookingId: 'b4', guestName: 'Tenzing Sherpa', status: 'rejected', reason: 'sold_out', resolution: 'reject', kind: 'new' }),
    bookingRow({ id: '00000000-0000-4000-8000-0000000000b5', bookingId: 'b5', otaName: 'Agoda', otaCode: '1180301', guestName: 'Anna Berg', status: 'applied', reason: null, kind: 'cancel', reservations: [{ id: '00000000-0000-4000-8000-0000000000e2', confirmationNo: 'PKR-26-00398', status: 'cancelled' }] }),
  ],
  choices: {
    roomTypes: [{ id: '00000000-0000-4000-8000-0000000000a1', code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, isActive: true }, { id: '00000000-0000-4000-8000-0000000000a2', code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 3, isActive: true }],
    plans: [{ id: '00000000-0000-4000-8000-0000000000d1', code: 'BAR', name: 'Best available', parentId: null, isActive: true }],
  },
  ...extra,
});

export const reservationChannel = (): ReservationChannel => ({
  otaName: 'Booking.com',
  otaCode: '4012-558-221',
  revisions: [
    { ...bookingRow({ kind: 'modify', status: 'applied', reason: null, departure: '2026-12-16', amount: '22000.00', receivedAt: '2026-12-08T11:40:00Z' }) },
    { ...bookingRow({ status: 'applied', reason: null }) },
  ].map(({ reservations: _, ...row }) => row),
});
