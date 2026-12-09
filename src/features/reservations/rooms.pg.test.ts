import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { assignRoom, createReservation } from './actions';

// Unit 2.4 on real Postgres: ten front-desk users drop ten overlapping reservations into the same room at
// once. The room row lock and the gist EXCLUDE must leave exactly one holding it. PGlite can't run this.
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

describe.skipIf(!TEST_PG_URL)('concurrent room assignment (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', type: '', plan: '', guest: '', room: '' };
  let pool: Pool;
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input });

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 12 });
    h.db = drizzle({ client: pool, schema });
    h.session = { userId: 'user_admin', orgId, orgRole: 'org:admin' };
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      const [t] = await tx.insert(schema.roomType).values({ orgId, propertyId: ids.property, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      ids.type = t!.id;
      const [r] = await tx.insert(schema.room).values({ orgId, propertyId: ids.property, roomTypeId: ids.type, number: '101' }).returning({ id: schema.room.id });
      ids.room = r!.id;
      await tx.insert(schema.roomTypeInventory).values([0, 1, 2, 3].map(i => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: addDays(TODAY, i), physical: 10 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId: ids.property, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      ids.plan = plan!.id;
      await tx.insert(schema.ratePrice).values([0, 1, 2, 3].map(i => ({ orgId, propertyId: ids.property, ratePlanId: ids.plan, roomTypeId: ids.type, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha' }).returning({ id: schema.guest.id });
      ids.guest = g!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('lets exactly one of ten simultaneous assigns to the same room succeed', async () => {
    const reservations: string[] = [];
    for (let i = 0; i < 10; i++) {
      // Every stay covers night 1, so all ten overlap
      const booked = await call(createReservation, { guestId: ids.guest, roomTypeId: ids.type, ratePlanId: ids.plan, arrival: addDays(TODAY, i % 2), departure: addDays(TODAY, 2 + (i % 2)), adults: 2, children: 0, source: 'phone', guarantee: 'none', specialRequests: '', override: null });
      reservations.push(booked.data.id);
    }
    const results = await Promise.all(reservations.map(reservationId => call(assignRoom, { reservationId, roomId: ids.room, from: null })));

    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.filter(r => !r.ok).map(r => r.error.code)).toEqual(Array.from({ length: 9 }).fill('ROOM_CONFLICT'));

    const held = await h.db.select().from(schema.roomAssignment).where(eq(schema.roomAssignment.roomId, ids.room));

    expect(held.filter(x => x.releasedAt === null)).toHaveLength(1);
  });
});
