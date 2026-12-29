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
import { createGroupBlock, pickUpReservation, releaseGroupBlock } from './actions';

// Unit 12.1 on real Postgres: 12 simultaneous pick-ups race for a block holding 4 rooms while the block is
// released. The block row lock and `picked <= held` must let at most 4 through, and the inventory must end
// with exactly what the block's reservations use. PGlite can't run this (one connection).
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
const day = (n: number) => addDays(TODAY, n);

describe.skipIf(!TEST_PG_URL)('concurrent group pick-ups (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', type: '', plan: '', guest: '' };
  let pool: Pool;
  const call = <I>(fn: (c: { propertySlug: string; propertyId: string; idempotencyKey: string; input: I }) => Promise<unknown>, input: I) =>
    fn({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input }) as Promise<{ ok: boolean; data?: any; error?: any }>;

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
      await tx.insert(schema.roomTypeInventory).values([0, 1, 2, 3, 4].map(i => ({ orgId, propertyId: ids.property, roomTypeId: ids.type, stayDate: day(i), physical: 10 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId: ids.property, code: 'GRP', name: 'Group', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      ids.plan = plan!.id;
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha' }).returning({ id: schema.guest.id });
      ids.guest = g!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('lets at most 4 of 12 parallel pick-ups into a block of 4, racing its release, and keeps inventory exact', async () => {
    const made = await call(createGroupBlock, {
      name: 'Tour',
      ratePlanId: ids.plan,
      arrival: day(2),
      departure: day(4),
      releaseDate: day(1),
      contactName: '',
      contactEmail: '',
      contactPhone: '',
      notes: '',
      rooms: [{ roomTypeId: ids.type, rate: '3000', counts: [4, 4] }],
    });

    expect(made.ok).toBe(true);

    const blockId = made.data.id as string;
    const results = await Promise.all([
      ...Array.from({ length: 12 }, () => call(pickUpReservation, {
        blockId,
        guestId: ids.guest,
        roomTypeId: ids.type,
        arrival: day(2),
        departure: day(4),
        adults: 2,
        children: 0,
        source: 'email',
        guarantee: 'none',
        specialRequests: '',
      })),
      call(releaseGroupBlock, { id: blockId, version: 1 }),
    ]);
    const pickUps = results.slice(0, 12);
    const picked = pickUps.filter(r => r.ok).length;

    expect(results.at(-1)!.ok).toBe(true);
    expect(picked).toBeLessThanOrEqual(4);
    expect(pickUps.filter(r => !r.ok).every(r => ['NO_AVAILABILITY', 'CONFLICT'].includes(r.error.code))).toBe(true);

    // Released: the block holds exactly its reservations, and so does the inventory
    const nights = await systemTransaction(h.db, tx => tx.select().from(schema.groupBlockNight).where(eq(schema.groupBlockNight.blockId, blockId)));
    const inventory = await systemTransaction(h.db, tx => tx.select().from(schema.roomTypeInventory).where(eq(schema.roomTypeInventory.roomTypeId, ids.type)).orderBy(schema.roomTypeInventory.stayDate));

    expect(nights.map(n => [n.held, n.picked])).toEqual([[picked, picked], [picked, picked]]);
    expect(inventory.map(i => i.sold)).toEqual([0, 0, picked, picked, 0]);
  });
});
