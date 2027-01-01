import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { and, eq, like } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { closeEvent, createEquipmentItem, createEvent, createVenue, setEventStatus } from './actions';

// Units 14.2–14.3 on real Postgres (ADR-042): 6 events booked in one hall at the same time are all confirmed
// at once. Each confirm's own check sees no confirmed rival, so only the exclusion constraint on
// `event_session` can keep them apart: exactly one may succeed. And an event closed twice at the same time
// posts its charges once. Unit 15.6: 5 events in 5 halls at the same time, each booking one of the hotel's 2
// projectors, all confirmed at once: the trigger locks the item, so exactly 2 may succeed. PGlite can't run
// this (one connection).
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

describe.skipIf(!TEST_PG_URL)('concurrent event confirms (real Postgres)', () => {
  // Unique per run: audit_log is append-only, so test rows are never cleaned up
  const orgId = `org_pg_${crypto.randomUUID()}`;
  const ids = { property: '', venue: '' };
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
      await seedAccounting(tx, { orgId, propertyId: ids.property });
    });
    const made = await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Everest Hall', nameNe: '', capacities: { theatre: 120 }, halfDay: '', fullDay: '25000', evening: '', sort: 0 });
    ids.venue = made.data.id;
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('confirms exactly one of 6 events racing for the same hall and time', async () => {
    const booked = await Promise.all(Array.from({ length: 6 }, (_, i) => call(createEvent, {
      name: `Training ${i + 1}`,
      type: 'training',
      companyAccountId: null,
      organiserName: `NGO ${i + 1}`,
      organiserPan: '',
      contactName: 'Sita Sharma',
      contactPhone: '',
      contactEmail: '',
      notes: '',
      specialRequests: '',
      // Each starts an hour later than the one before, so every pair overlaps
      days: [{ date: addDays(TODAY, 3), expected: 40, guaranteed: 40, actual: null, sessions: [{ venueId: ids.venue, slot: 'custom', start: `0${8 + (i % 2)}:${i < 2 ? '00' : '30'}`, end: '17:00', layout: 'theatre', price: '25000' }] }],
    })));

    expect(booked.every(r => r.ok)).toBe(true);

    const confirms = await Promise.all(booked.map(r => call(setEventStatus, { id: r.data.id, version: r.data.version, status: 'confirmed' })));

    expect(confirms.filter(r => r.ok)).toHaveLength(1);
    expect(confirms.filter(r => !r.ok).map(r => [r.error.code, r.error.fieldErrors?.venueId?.[0]])).toEqual(Array.from({ length: 5 }, () => ['CONFLICT', 'taken']));

    const holding = await h.db
      .select({ eventId: schema.eventSession.eventId })
      .from(schema.eventSession)
      .where(and(eq(schema.eventSession.orgId, orgId), eq(schema.eventSession.blocksVenue, true)));

    expect(holding).toHaveLength(1);
  });

  it('posts an event\'s charges once when it is closed twice at the same time', async () => {
    const date = addDays(TODAY, 20);
    const booked = await call(createEvent, {
      name: 'Closing race',
      type: 'meeting',
      companyAccountId: null,
      organiserName: 'NGO Race',
      organiserPan: '',
      contactName: 'Sita Sharma',
      contactPhone: '',
      contactEmail: '',
      notes: '',
      specialRequests: '',
      days: [{ date, expected: 30, guaranteed: 30, actual: null, sessions: [{ venueId: ids.venue, slot: 'custom', start: '06:00', end: '07:00', layout: 'theatre', price: '5000' }] }],
      lines: [{ kind: 'extra', description: 'Projector', chargeCodeId: (await h.db.select({ id: schema.chargeCode.id }).from(schema.chargeCode).where(and(eq(schema.chargeCode.propertyId, ids.property), eq(schema.chargeCode.code, 'EVENT_EXTRA'))))[0]!.id, quantity: 1, price: '2000', dates: [], discount: null }],
    });

    expect(booked.ok).toBe(true);

    const confirmed = await call(setEventStatus, { id: booked.data.id, version: booked.data.version, status: 'confirmed' });

    expect(confirmed.ok).toBe(true);

    await systemTransaction(h.db, tx => tx.update(schema.property).set({ currentBusinessDate: date }).where(eq(schema.property.id, ids.property)));
    const close = () => call(closeEvent, { id: booked.data.id, version: confirmed.data.version, days: [{ date, actual: 30 }], meals: [] });
    const results = await Promise.all([close(), close(), close()]);

    expect(results.filter(r => r.ok)).toHaveLength(1);

    const posted = await h.db.select().from(schema.folioPosting).where(and(like(schema.folioPosting.sourceRef, `event:${booked.data.id}:%`), eq(schema.folioPosting.kind, 'charge')));

    expect(posted.map(p => p.amountMinor).sort()).toEqual([2000_00n, 5000_00n]);
  });

  it('confirms at most as many events as there are projectors when they race for them (Unit 15.6)', async () => {
    const date = addDays(TODAY, 25);
    const projector = (await call(createEquipmentItem, { name: 'Projector', nameNe: '', quantity: 2 })).data.id as string;
    const halls = await Promise.all(Array.from({ length: 5 }, async (_, i) => (await call(createVenue, { category: 'meeting_room', equipment: [], name: `Room ${i + 1}`, nameNe: '', capacities: { boardroom: 20 }, halfDay: '', fullDay: '5000', evening: '', sort: i + 1 })).data.id as string));
    const booked = await Promise.all(halls.map((venueId, i) => call(createEvent, {
      name: `Workshop ${i + 1}`,
      type: 'meeting',
      companyAccountId: null,
      organiserName: `NGO ${i + 1}`,
      organiserPan: '',
      contactName: 'Sita Sharma',
      contactPhone: '',
      contactEmail: '',
      notes: '',
      specialRequests: '',
      days: [{ date, expected: 10, guaranteed: 10, actual: null, sessions: [{ venueId, slot: 'custom', start: '10:00', end: '12:00', layout: 'boardroom', price: '5000', equipment: [{ itemId: projector, quantity: 1 }] }] }],
    })));

    expect(booked.every(r => r.ok)).toBe(true);

    const confirms = await Promise.all(booked.map(r => call(setEventStatus, { id: r.data.id, version: r.data.version, status: 'confirmed' })));

    expect(confirms.filter(r => r.ok)).toHaveLength(2);
    expect(confirms.filter(r => !r.ok).map(r => [r.error.code, r.error.fieldErrors?.equipment?.[0]])).toEqual(Array.from({ length: 3 }, () => ['CONFLICT', 'short']));

    const held = await h.db
      .select({ quantity: schema.eventSessionEquipment.quantity })
      .from(schema.eventSessionEquipment)
      .innerJoin(schema.eventSession, eq(schema.eventSession.id, schema.eventSessionEquipment.sessionId))
      .where(and(eq(schema.eventSessionEquipment.itemId, projector), eq(schema.eventSession.blocksVenue, true)));

    expect(held).toHaveLength(2);
  });
});
