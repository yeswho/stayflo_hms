import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { getTapeChart } from './queries';

// Unit 2.5 performance check (PRD: tape chart 200 × 31 < 300 ms server time). A full hotel of 200 rooms
// in 10 types, every room booked back to back for six weeks (about 2,400 stays and their holds, plus a
// released row per stay as move history), 100 unassigned stays and a block per type. The chart for 31
// nights is read five times after a warm-up and the median must stay under the budget. Run with
// TEST_PG_URL set (see CLAUDE.md); it prints the timings.
const h = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof schema> }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

const TODAY = '2026-12-07';
const TYPES = 10;
const ROOMS_PER_TYPE = 20;
const BUDGET_MS = 300;

describe.skipIf(!TEST_PG_URL)('tape chart 200 rooms × 31 nights (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID()}`;
  let pool: Pool;
  let ctx: TenantContext;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 4 });
    h.db = drizzle({ client: pool, schema });
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      const propertyId = p!.id;
      ctx = { orgId, propertyId, businessDate: TODAY } as TenantContext;
      const types = await tx.insert(schema.roomType).values(Array.from({ length: TYPES }, (_, i) => ({ orgId, propertyId, code: `T${i}`, name: `Type ${i}`, baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, sort: i }))).returning({ id: schema.roomType.id });
      const rooms = await tx.insert(schema.room).values(types.flatMap((t, ti) => Array.from({ length: ROOMS_PER_TYPE }, (_, i) => ({
        orgId,
        propertyId,
        roomTypeId: t.id,
        number: String((ti + 1) * 100 + i + 1),
        hkStatus: (['clean', 'dirty', 'inspected', 'pickup'] as const)[i % 4],
      })))).returning({ id: schema.room.id, roomTypeId: schema.room.roomTypeId });
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId, propertyId, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha', lastName: 'Gurung' }).returning({ id: schema.guest.id });
      let n = 0;
      const stay = (roomTypeId: string, arrival: string, departure: string) => ({
        orgId,
        propertyId,
        confirmationNo: `POK-${String(++n).padStart(6, '0')}`,
        guestId: g!.id,
        roomTypeId,
        ratePlanId: plan!.id,
        arrival,
        departure,
        adults: 2,
        source: 'phone' as const,
      });
      // Every room full from a week before the window to a week after it, in 2–4 night stays
      const held: { roomId: string; roomTypeId: string; arrival: string; departure: string }[] = [];
      rooms.forEach((r, ri) => {
        let night = -7;
        while (night < 38) {
          const length = 2 + ((ri + night + 7) % 3);
          held.push({ roomId: r.id, roomTypeId: r.roomTypeId, arrival: addDays(TODAY, night), departure: addDays(TODAY, night + length) });
          night += length;
        }
      });
      for (let i = 0; i < held.length; i += 500) {
        const chunk = held.slice(i, i + 500);
        const created = await tx.insert(schema.reservation).values(chunk.map(x => stay(x.roomTypeId, x.arrival, x.departure))).returning({ id: schema.reservation.id });
        const base = (x: (typeof chunk)[number], j: number) => ({ orgId, propertyId, roomId: x.roomId, kind: 'reservation' as const, reservationId: created[j]!.id, startDate: x.arrival, endDate: x.departure });
        await tx.insert(schema.roomAssignment).values(chunk.map((x, j) => ({ ...base(x, j), releasedAt: new Date() })));
        await tx.insert(schema.roomAssignment).values(chunk.map(base));
      }
      await tx.insert(schema.reservation).values(Array.from({ length: 100 }, (_, i) => stay(types[i % TYPES]!.id, addDays(TODAY, i % 31), addDays(TODAY, (i % 31) + 2))));
      // The last room of each type is under repair for the last week instead
      await tx.insert(schema.roomAssignment).values(types.map((_, ti) => ({ orgId, propertyId, roomId: rooms[ti * ROOMS_PER_TYPE]!.id, kind: 'block' as const, blockType: 'out_of_service' as const, blockReason: 'Inspection', startDate: addDays(TODAY, 3), endDate: addDays(TODAY, 4) })));
      await tx.execute('analyze room_assignment; analyze reservation; analyze room');
    });
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
  });

  it(`reads the chart in under ${BUDGET_MS} ms (median of five)`, async () => {
    const chart = await getTapeChart(ctx, TODAY, 31);

    expect(chart.types).toHaveLength(TYPES);
    expect(chart.types.flatMap(t => t.rooms)).toHaveLength(TYPES * ROOMS_PER_TYPE);
    expect(chart.types.flatMap(t => t.unassigned.flat())).toHaveLength(100);

    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      await getTapeChart(ctx, TODAY, 31);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    // eslint-disable-next-line no-console
    console.info(`tape chart 200 × 31: ${times.map(t => t.toFixed(0)).join(', ')} ms (median ${times[2]!.toFixed(0)})`);

    expect(times[2]).toBeLessThan(BUDGET_MS);
  });
});
