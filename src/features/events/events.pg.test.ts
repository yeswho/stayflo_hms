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
import { createEvent, createVenue, setEventStatus } from './actions';

// Unit 14.2 on real Postgres (ADR-042): 6 events booked in one hall at the same time are all confirmed at
// once. Each confirm's own check sees no confirmed rival, so only the exclusion constraint on
// `event_session` can keep them apart: exactly one may succeed. PGlite can't run this (one connection).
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
    });
    const made = await call(createVenue, { name: 'Everest Hall', nameNe: '', capacities: { theatre: 120 }, halfDay: '', fullDay: '25000', evening: '', sort: 0 });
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
    expect(confirms.filter(r => !r.ok).every(r => r.error.code === 'CONFLICT' && r.error.fieldErrors.venueId[0] === 'taken')).toBe(true);

    const holding = await h.db
      .select({ eventId: schema.eventSession.eventId })
      .from(schema.eventSession)
      .where(and(eq(schema.eventSession.orgId, orgId), eq(schema.eventSession.blocksVenue, true)));

    expect(holding).toHaveLength(1);
  });
});
