import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { createReservation, modifyReservation } from './actions';

// Unit 2.3 on real Postgres: simultaneous edits of one reservation (row lock + version) and simultaneous
// extensions into the last room (ordered inventory updates + CHECK). PGlite can't run this (one connection).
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

describe.skipIf(!TEST_PG_URL)('concurrent modifications (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', type: '', plan: '', guest: '' };
  let pool: Pool;
  const call = <I>(fn: typeof createReservation | typeof modifyReservation, input: I) =>
    (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input });
  const stay = (arrival: string, departure: string) => ({ roomTypeId: ids.type, ratePlanId: ids.plan, arrival, departure, adults: 2, children: 0 });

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
      await tx.insert(schema.roomTypeInventory).values([0, 1, 2, 3].map(i => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: addDays(TODAY, i), physical: 6 })));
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

  it('lets one of five simultaneous edits of the same version through; the others get VERSION_CONFLICT', async () => {
    const booked = await call(createReservation, { guestId: ids.guest, ...stay(TODAY, addDays(TODAY, 1)), source: 'phone', guarantee: 'none', specialRequests: '', override: null });
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => call(modifyReservation, {
      id: booked.data.id,
      version: 1,
      ...stay(TODAY, addDays(TODAY, 1)),
      guarantee: 'none',
      specialRequests: `Edit ${i}`,
      override: null,
    })));

    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.filter(r => !r.ok).map(r => r.error.code)).toEqual(Array.from({ length: 4 }).fill('VERSION_CONFLICT'));
  });

  it('lets exactly as many extensions into the last rooms as there are rooms', async () => {
    // Night 3 keeps 2 rooms; six one-night stays on night 2 all try to extend into it at once
    await h.db.update(schema.roomTypeInventory).set({ physical: 2 }).where(and(eq(schema.roomTypeInventory.roomTypeId, ids.type), eq(schema.roomTypeInventory.stayDate, addDays(TODAY, 3))));
    const ids6 = [];
    for (let i = 0; i < 6; i++) {
      ids6.push((await call(createReservation, { guestId: ids.guest, ...stay(addDays(TODAY, 2), addDays(TODAY, 3)), source: 'phone', guarantee: 'none', specialRequests: '', override: null })).data.id);
    }
    const results = await Promise.all(ids6.map(id => call(modifyReservation, {
      id,
      version: 1,
      ...stay(addDays(TODAY, 2), addDays(TODAY, 4)),
      guarantee: 'none',
      specialRequests: '',
      override: null,
    })));

    expect(results.filter(r => r.ok)).toHaveLength(2);
    expect(results.filter(r => !r.ok).map(r => r.error.code)).toEqual(Array.from({ length: 4 }).fill('NO_AVAILABILITY'));

    const [night3] = await h.db.select({ sold: schema.roomTypeInventory.sold }).from(schema.roomTypeInventory).where(and(eq(schema.roomTypeInventory.roomTypeId, ids.type), eq(schema.roomTypeInventory.stayDate, addDays(TODAY, 3))));

    expect(night3!.sold).toBe(2);
  });
});
