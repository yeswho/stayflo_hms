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
import { createReservation } from './actions';

// ADR-005 on real Postgres: 20 simultaneous bookings race for 5 rooms. The inventory CHECK and the row
// locks of the conditional UPDATE must let exactly 5 through. PGlite can't run this (one connection).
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

describe.skipIf(!TEST_PG_URL)('concurrent bookings (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', type: '', plan: '', guest: '' };
  let pool: Pool;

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
      await tx.insert(schema.roomTypeInventory).values([0, 1, 2].map(i => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: addDays(TODAY, i), physical: 5 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId: ids.property, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      ids.plan = plan!.id;
      await tx.insert(schema.ratePrice).values([0, 1, 2].map(i => ({ orgId, propertyId: ids.property, ratePlanId: ids.plan, roomTypeId: ids.type, stayDate: addDays(TODAY, i), amountMinor: 5_000_00n })));
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha' }).returning({ id: schema.guest.id });
      ids.guest = g!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('lets exactly 5 of 20 parallel bookings for 5 rooms through; the rest get NO_AVAILABILITY', async () => {
    // Overlapping stays: some cover nights 0–1, some 1–2, so they contend on the shared night
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => createReservation({
      propertySlug: 'pokhara',
      propertyId: ids.property,
      idempotencyKey: crypto.randomUUID(),
      input: {
        guestId: ids.guest,
        roomTypeId: ids.type,
        ratePlanId: ids.plan,
        arrival: addDays(TODAY, i % 2),
        departure: addDays(TODAY, (i % 2) + 2),
        adults: 2,
        children: 0,
        source: 'phone',
        guarantee: 'none',
        specialRequests: '',
        override: null,
      },
    })));

    const succeeded = results.filter(r => r.ok);

    expect(succeeded).toHaveLength(5);
    expect(results.filter(r => !r.ok).map(r => !r.ok && r.error.code)).toEqual(Array.from({ length: 15 }).fill('NO_AVAILABILITY'));

    const inventory = await h.db.select({ sold: schema.roomTypeInventory.sold }).from(schema.roomTypeInventory).where(eq(schema.roomTypeInventory.roomTypeId, ids.type)).orderBy(schema.roomTypeInventory.stayDate);
    const reservations = await h.db.select({ arrival: schema.reservation.arrival, no: schema.reservation.confirmationNo }).from(schema.reservation).where(eq(schema.reservation.orgId, orgId));

    // The shared night 1 is full; nights 0 and 2 hold whichever stays won
    expect(inventory[1]!.sold).toBe(5);
    expect(inventory[0]!.sold + inventory[2]!.sold).toBe(5);
    expect(reservations).toHaveLength(5);
    // Numbers are unique and consecutive: rolled-back bookings gave theirs back
    expect(reservations.map(r => r.no).sort()).toEqual(['POK-100001', 'POK-100002', 'POK-100003', 'POK-100004', 'POK-100005']);
  });
});
