import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { connectChannel, refreshChannelCatalog, saveChannelMapping, setChannelStatus } from '@/features/channels/actions';
import { fakeChannelState, wipeFakeChannel } from '@/features/channels/providers/fake';
import { captureChange, pushConnection } from '@/features/channels/service/ari';
import { createReservation } from '@/features/reservations/actions';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The ARI push on real Postgres (Unit 9.3): bookings and pushes run at the same time. Pushes serialize on
// the connection row, a change committed during a push stays dirty, and once the last push has run the
// channel shows exactly what is left to sell. PGlite can't run this (one connection).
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
const PARTNER = `fake-pg-${crypto.randomUUID()}`;

describe.skipIf(!TEST_PG_URL)('ARI push under concurrent bookings (real Postgres)', () => {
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
  const push = () => tenantTransaction(h.db, scope(), tx => pushConnection(tx, scope(), ids.connection)).catch((error: { reason?: string }) => {
    // The fake channel's per-minute limit: the job would retry later with the rows kept
    if (error.reason !== 'rate_limited') {
      throw error;
    }
  });

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 20 });
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      const [t] = await tx.insert(schema.roomType).values({ orgId, propertyId: ids.property, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      ids.type = t!.id;
      await tx.insert(schema.roomTypeInventory).values([0, 1, 2].map(i => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: addDays(TODAY, i), physical: 8 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId: ids.property, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      ids.plan = plan!.id;
      await tx.insert(schema.ratePrice).values([0, 1, 2].map(i => ({ orgId, propertyId: ids.property, ratePlanId: ids.plan, roomTypeId: ids.type, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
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
    await push();
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('12 bookings racing 6 pushes for 8 rooms: the last push leaves the channel showing what is left', async () => {
    // A booking, then its `ari.changed` job as the worker runs it once the booking committed
    const book = async (i: number) => {
      const arrival = addDays(TODAY, i % 2);
      const result = await createReservation({
        propertySlug: 'pokhara',
        propertyId: ids.property,
        idempotencyKey: crypto.randomUUID(),
        input: { guestId: ids.guest, roomTypeId: ids.type, ratePlanId: ids.plan, arrival, departure: addDays(arrival, 1), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null },
      });
      await tenantTransaction(h.db, scope(), tx => captureChange(tx, scope(), { roomTypeId: ids.type, from: arrival, to: arrival, availabilityOnly: true }));
      return result;
    };
    const results = await Promise.all([
      ...Array.from({ length: 12 }, (_, i) => book(i)),
      ...Array.from({ length: 6 }, () => push()),
    ]);

    expect(results.slice(0, 12).every(r => r && (r as { ok: boolean }).ok)).toBe(true);

    // A push the limit refused retries later: a minute on, the last one goes through
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await push();
    vi.restoreAllMocks();
    const sold = await systemTransaction(h.db, tx => tx.select({ night: schema.roomTypeInventory.stayDate, sold: schema.roomTypeInventory.sold }).from(schema.roomTypeInventory).where(eq(schema.roomTypeInventory.roomTypeId, ids.type)));
    const channel = fakeChannelState(PARTNER);

    for (const row of sold) {
      expect(channel.availability.get(`fake-dbl|${row.night}`)).toBe(8 - row.sold);
    }

    const [left] = await systemTransaction(h.db, tx => tx.select({ n: count() }).from(schema.channelAriDirty).where(and(eq(schema.channelAriDirty.orgId, orgId), eq(schema.channelAriDirty.connectionId, ids.connection))));

    expect(left!.n).toBe(0);
  });
});
