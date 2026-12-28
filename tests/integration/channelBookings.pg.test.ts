import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectChannel, refreshChannelCatalog, saveChannelMapping, setChannelStatus } from '@/features/channels/actions';
import { fakeBooking, wipeFakeChannel } from '@/features/channels/providers/fake';
import { applyNext, pullBookings } from '@/features/channels/service/bookings';
import { createReservation } from '@/features/reservations/actions';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// OTA bookings on real Postgres (Unit 9.4): an OTA booking and a front-desk booking race for the last room.
// The inventory CHECK decides: exactly one is booked, and a refused OTA booking waits for staff with
// nothing taken. PGlite can't run this (one connection).
const h = vi.hoisted(() => ({
  db: undefined as unknown as NodePgDatabase<typeof schema>,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

const TODAY = '2026-12-07';
const ROUNDS = 6;
const PARTNER = `fake-pg-${crypto.randomUUID()}`;

describe.skipIf(!TEST_PG_URL)('OTA bookings racing the front desk (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', type: '', plan: '', guest: '', connection: '' };
  const scope = () => ({ orgId, propertyId: ids.property });
  let pool: Pool;

  const call = async (fn: unknown, input: object) => {
    const result = await (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input });
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    return result.data;
  };

  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    pool = await createPgTestPool({ max: 20 });
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      const [t] = await tx.insert(schema.roomType).values({ orgId, propertyId: ids.property, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      ids.type = t!.id;
      // One room a night: each round races for one night
      await tx.insert(schema.roomTypeInventory).values(Array.from({ length: ROUNDS + 1 }, (_, i) => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: addDays(TODAY, i), physical: 1 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId: ids.property, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      ids.plan = plan!.id;
      await tx.insert(schema.ratePrice).values(Array.from({ length: ROUNDS + 1 }, (_, i) => ({ orgId, propertyId: ids.property, ratePlanId: ids.plan, roomTypeId: ids.type, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha' }).returning({ id: schema.guest.id });
      ids.guest = g!.id;
    });
    wipeFakeChannel(PARTNER);
    ids.connection = (await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: PARTNER, apiKey: '' })).id;
    await call(refreshChannelCatalog, { connectionId: ids.connection });
    await call(saveChannelMapping, {
      connectionId: ids.connection,
      rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.type }, { channelRoomCode: 'fake-twn', roomTypeId: null }, { channelRoomCode: 'fake-ste', roomTypeId: null }],
      rates: [{ channelRateCode: 'fake-dbl-bar', ratePlanId: ids.plan, occupancy: 2, markupBps: 0, active: true }],
    });
    await call(setChannelStatus, { connectionId: ids.connection, status: 'active' });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool?.end();
  });

  it('for each last room, exactly one of the OTA and the front desk books it', async () => {
    for (let round = 1; round <= ROUNDS; round++) {
      const arrival = addDays(TODAY, round);
      fakeBooking(PARTNER, {
        booking_id: `race-${round}`,
        status: 'new',
        ota_name: 'Booking.com',
        ota_reservation_code: `BDC-${round}`,
        arrival_date: arrival,
        departure_date: addDays(arrival, 1),
        currency: 'NPR',
        amount: '6000.00',
        customer: { name: 'Ota', surname: `Guest ${round}`, mail: `ota${round}@example.com` },
        rooms: [{ booking_room_id: 'r1', room_type_id: 'fake-dbl', rate_plan_id: 'fake-dbl-bar', checkin_date: arrival, checkout_date: addDays(arrival, 1), occupancy: { adults: 2 } }],
      });
      await tenantTransaction(h.db, scope(), tx => pullBookings(tx, scope(), ids.connection));

      const [direct, ota] = await Promise.all([
        createReservation({
          propertySlug: 'pokhara',
          propertyId: ids.property,
          idempotencyKey: crypto.randomUUID(),
          input: { guestId: ids.guest, roomTypeId: ids.type, ratePlanId: ids.plan, arrival, departure: addDays(arrival, 1), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null },
        }),
        tenantTransaction(h.db, scope(), tx => applyNext(tx, scope(), ids.connection)),
      ]);

      const directWon = direct.ok;

      const [stored] = await systemTransaction(h.db, tx => tx.select({ status: schema.channelBooking.status, reason: schema.channelBooking.reason }).from(schema.channelBooking).where(and(eq(schema.channelBooking.connectionId, ids.connection), eq(schema.channelBooking.bookingId, `race-${round}`))));
      if (directWon) {
        expect(ota).toMatchObject({ applied: 0, attention: 1 });
        expect(stored).toEqual({ status: 'needs_attention', reason: 'sold_out' });
      } else {
        expect(direct).toMatchObject({ ok: false, error: { code: 'NO_AVAILABILITY' } });
        expect(ota).toMatchObject({ applied: 1, attention: 0 });
        expect(stored).toEqual({ status: 'applied', reason: null });
      }

      const [night] = await systemTransaction(h.db, tx => tx.select({ sold: schema.roomTypeInventory.sold }).from(schema.roomTypeInventory).where(and(eq(schema.roomTypeInventory.roomTypeId, ids.type), eq(schema.roomTypeInventory.stayDate, arrival))));

      expect(night!.sold).toBe(1);
    }

    const booked = await systemTransaction(h.db, tx => tx.select({ source: schema.reservation.source }).from(schema.reservation).where(eq(schema.reservation.propertyId, ids.property)));

    expect(booked).toHaveLength(ROUNDS);
  });
});
