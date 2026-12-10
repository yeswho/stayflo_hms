import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { deliverOrder } from './service/kitchen';
import { placeOrder } from './service/orders';
import { orderingStay } from './service/stay';

// Unit 5.4 on real Postgres: a busy dinner hour, many rooms ordering at once. The kot_sequence row lock
// must hand out 1..N with no gap and no duplicate, and a rolled-back order must give its number back.
// Unit 5.7: several waiters delivering one order at once bill it once (the order's row lock).
const h = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof schema> }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

const TODAY = '2026-12-07';

describe.skipIf(!TEST_PG_URL)('concurrent room-service orders (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID().replaceAll('-', '')}`;
  const ids = { property: '', reservation: '', item: '' };
  let pool: Pool;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: 12 });
    h.db = drizzle({ client: pool, schema });
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      ids.property = p!.id;
      const s = { orgId, propertyId: p!.id };
      await seedAccounting(tx, s);
      const [food] = await tx.select({ id: schema.chargeCode.id }).from(schema.chargeCode).where(eq(schema.chargeCode.propertyId, p!.id)).limit(1);
      const [type] = await tx.insert(schema.roomType).values({ ...s, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      const [r] = await tx.insert(schema.room).values({ ...s, roomTypeId: type!.id, number: '101' }).returning({ id: schema.room.id });
      const [plan] = await tx.insert(schema.ratePlan).values({ ...s, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      const [g] = await tx.insert(schema.guest).values({ orgId, firstName: 'Asha', lastName: 'Gurung', nationality: 'NP' }).returning({ id: schema.guest.id });
      const [res] = await tx.insert(schema.reservation).values({ ...s, confirmationNo: 'R-1', guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: '2026-12-06', departure: '2026-12-09', adults: 2, status: 'checked_in', source: 'phone', checkedInAt: new Date('2026-12-06T10:00:00Z') }).returning({ id: schema.reservation.id });
      ids.reservation = res!.id;
      await tx.insert(schema.businessDay).values({ ...s, businessDate: TODAY });
      await tx.insert(schema.folio).values({ ...s, reservationId: res!.id, payeeName: 'Asha Gurung' });
      await tx.insert(schema.roomAssignment).values({ ...s, roomId: r!.id, kind: 'reservation', reservationId: res!.id, startDate: '2026-12-06', endDate: '2026-12-09' });
      const [category] = await tx.insert(schema.menuCategory).values({ ...s, name: 'Mains' }).returning({ id: schema.menuCategory.id });
      const [item] = await tx.insert(schema.menuItem).values({ ...s, categoryId: category!.id, name: 'Momo', chargeCodeId: food!.id, priceMinor: 45000n, currency: 'NPR' }).returning({ id: schema.menuItem.id });
      ids.item = item!.id;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  const place = (fail = false) => tenantTransaction(h.db, { orgId }, async (tx) => {
    const scope = { orgId, propertyId: ids.property, businessDate: TODAY };
    const stay = await orderingStay(tx, scope, TODAY, { reservationId: ids.reservation });
    const placed = await placeOrder(tx, scope, stay!, { items: [{ menuItemId: ids.item, quantity: 1, note: '' }], note: '', source: 'staff', placedBy: 'user_pg' });
    if (fail) {
      throw new Error('rolled back');
    }
    return placed.kotNo;
  });

  it('numbers twenty orders placed at once 1..20, and a rolled-back order uses no number', async () => {
    const settled = await Promise.allSettled(Array.from({ length: 21 }, (_, i) => place(i === 7)));
    const numbers = settled.flatMap(r => (r.status === 'fulfilled' ? [r.value] : [])).sort((a, b) => a - b);

    expect(settled.filter(r => r.status === 'rejected')).toHaveLength(1);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));

    const stored = await systemTransaction(h.db, tx => tx.select({ kotNo: schema.kitchenOrder.kotNo }).from(schema.kitchenOrder).where(eq(schema.kitchenOrder.propertyId, ids.property)));

    expect(stored.map(o => o.kotNo).sort((a, b) => a - b)).toEqual(numbers);
  });

  it('bills an order once when five waiters deliver it at the same moment', async () => {
    const [ticket] = await systemTransaction(h.db, tx => tx
      .update(schema.kitchenOrder)
      .set({ status: 'ready', preparingAt: new Date(), readyAt: new Date() })
      .where(and(eq(schema.kitchenOrder.propertyId, ids.property), eq(schema.kitchenOrder.kotNo, 1)))
      .returning({ id: schema.kitchenOrder.id }));
    const ctx = { orgId, propertyId: ids.property, userId: 'user_waiter', currency: 'NPR', businessDate: TODAY } as Parameters<typeof deliverOrder>[0];

    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => tenantTransaction(h.db, { orgId }, tx => deliverOrder(ctx, tx, ticket!.id, async () => {}))));

    expect(settled.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(settled.filter(r => r.status === 'rejected').map(r => (r as PromiseRejectedResult).reason.code)).toEqual(['CONFLICT', 'CONFLICT', 'CONFLICT', 'CONFLICT']);

    const posted = await systemTransaction(h.db, tx => tx.select({ kind: schema.folioPosting.kind }).from(schema.folioPosting).where(eq(schema.folioPosting.propertyId, ids.property)));

    expect(posted.filter(p => p.kind === 'charge')).toHaveLength(1);
  });
});
