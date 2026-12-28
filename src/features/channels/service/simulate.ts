import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { addDays } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';
import { fakeBooking } from '../providers/fake';
import { channelMapping } from '../schema';
import { pullBookings } from './bookings';
import { ownConnection } from './connections';
import 'server-only';

// A booking from the fake channel, for development and the end-to-end test (Unit 9.5). The fake channel
// keeps its feed in the memory of the process that serves it, which the worker doesn't share, so this
// places the booking and pulls it in the same action: the revision is stored (encrypted) in the database
// and the worker applies it from there, as it would a real one.

type Audit = (entry: AuditEntry) => Promise<void>;

const GUESTS = [['Mira', 'Shah'], ['Daniel', 'Okafor'], ['Priya', 'Rai'], ['Anna', 'Berg'], ['Tenzing', 'Sherpa']] as const;
const NIGHTS = 2;
/** The nightly price it books at, in minor units of the property's currency. */
const NIGHTLY = 5_000_00n;

export async function simulateBooking(ctx: TenantContext, tx: DbExecutor, connectionId: string, audit: Audit) {
  const connection = await ownConnection(tx, ctx, connectionId);
  if (connection.provider !== 'fake' || process.env.NODE_ENV === 'production') {
    throw new DomainError('CONFLICT', 'Only the fake channel can simulate a booking.', { fieldErrors: { connectionId: ['test_only'] } });
  }
  const [rate] = await tx
    .select({ room: channelMapping.channelRoomCode, rate: channelMapping.channelRateCode, occupancy: channelMapping.occupancy })
    .from(channelMapping)
    .where(and(eq(channelMapping.orgId, ctx.orgId), eq(channelMapping.connectionId, connectionId), isNotNull(channelMapping.channelRateCode), isNotNull(channelMapping.ratePlanId), eq(channelMapping.active, true)))
    .orderBy(asc(channelMapping.channelRateCode))
    .limit(1);
  if (!rate) {
    throw new DomainError('CONFLICT', 'Map a rate first.', { fieldErrors: { connectionId: ['needs_mapping'] } });
  }
  const arrival = addDays(ctx.businessDate, 1);
  const departure = addDays(arrival, NIGHTS);
  const [firstName, lastName] = GUESTS[Math.floor(Math.random() * GUESTS.length)]!;
  const code = String(Math.floor(1_000_000_000 + Math.random() * 9_000_000_000));
  const price = toDecimalString(NIGHTLY, ctx.currency);
  const id = fakeBooking(connection.partnerPropertyId, {
    booking_id: crypto.randomUUID(),
    status: 'new',
    ota_name: 'Booking.com',
    ota_reservation_code: code,
    arrival_date: arrival,
    departure_date: departure,
    amount: toDecimalString(NIGHTLY * BigInt(NIGHTS), ctx.currency),
    currency: ctx.currency,
    ota_commission: toDecimalString((NIGHTLY * BigInt(NIGHTS) * 15n) / 100n, ctx.currency),
    payment_collect: 'property',
    inserted_at: new Date().toISOString().replace('Z', ''),
    customer: { name: firstName, surname: lastName, mail: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com` },
    rooms: [{
      booking_room_id: 'r1',
      room_type_id: rate.room,
      rate_plan_id: rate.rate,
      checkin_date: arrival,
      checkout_date: departure,
      days: Object.fromEntries(Array.from({ length: NIGHTS }, (_, i) => [addDays(arrival, i), price])),
      occupancy: { adults: Math.max(rate.occupancy ?? 1, 1), children: 0 },
    }],
  });
  const pulled = await pullBookings(tx, ctx, connectionId);
  if ('error' in pulled) {
    throw new DomainError('CONFLICT', 'The fake channel refused the pull.', { fieldErrors: { connectionId: [pulled.error] } });
  }
  await audit({ action: 'channel.simulate_booking', entityType: 'channel_connection', entityId: connectionId, after: { revisionId: id, otaCode: code, arrival, departure } });
  return { revisionId: id, otaCode: code };
}
