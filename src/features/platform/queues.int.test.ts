import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, jobRun, organization, outbox } from '@/models/Schema';
import { requirePlatform } from '@/server/platform';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { dispatchOutboxNow, retryQueueJobs, runQueueScheduler } from './actions';
import { PAGE_SIZE } from './model';
import { inspect, inspectorOrgs, parseFilters, queueOverview } from './queries';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  user: null as null | { id: string; publicMetadata: Record<string, unknown> },
  broker: {
    ping: async () => true,
    revive: async () => 'missing',
    snapshot: async () => ({ redis: { ok: false, endpoint: 'test', error: 'not used' }, queues: [], schedulers: null }),
  } as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session, currentUser: async () => h.user }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
vi.mock('./service/broker', () => ({ bullBroker: new Proxy({}, { get: (_, key: string) => h.broker[key] }) }));

const ORG = 'org_himalaya';
const PROPERTY = '00000000-0000-4000-8000-0000000000a1';
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

function signIn(role: 'support' | 'superadmin' | null, extra: Record<string, unknown> = {}) {
  h.session = { userId: 'user_staff', ...extra };
  h.user = { id: 'user_staff', publicMetadata: role ? { platformRole: role } : {} };
}

const db = () => h.testDb!.db as unknown as DbExecutor;

async function seedJob(values: Partial<typeof jobRun.$inferInsert> & { key: string }) {
  const { key, ...rest } = values;
  await db().insert(jobRun).values({ idempotencyKey: key, topic: 'invoice.render_pdf', payload: { propertyId: PROPERTY, invoiceId: uuid(900) }, ...rest });
}

describe('platform queue dashboard (FR-17.3)', () => {
  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await db().insert(organization).values({ id: ORG, name: 'Himalaya Hotels', clerkUpdatedAt: 0 });
    signIn('superadmin');
    h.broker.ping = async () => true;
    h.broker.revive = vi.fn(async () => 'missing');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  describe('requirePlatform()', () => {
    it('lets platform staff in and 404s everyone else', async () => {
      signIn('support');

      await expect(requirePlatform()).resolves.toMatchObject({ scope: 'platform', platformRole: 'support' });
      await expect(requirePlatform('platform.queue.manage')).rejects.toThrow();

      signIn(null);

      await expect(requirePlatform()).rejects.toThrow();

      // Support impersonating a hotel user is not a platform session
      signIn('superadmin', { actor: { sub: 'user_support' } });

      await expect(requirePlatform()).rejects.toThrow();

      h.session = {};

      await expect(requirePlatform()).rejects.toThrow();
    });
  });

  describe('reads', () => {
    beforeEach(async () => {
      await db().insert(outbox).values([
        { id: uuid(1), orgId: ORG, topic: 'invoice.render_pdf', payload: { propertyId: PROPERTY, invoiceId: uuid(901) }, availableAt: new Date(Date.now() - 120_000) },
        { id: uuid(2), orgId: ORG, topic: 'report.export', payload: { propertyId: PROPERTY, exportId: uuid(902) }, availableAt: new Date(Date.now() + 600_000) },
        { id: uuid(3), orgId: null, topic: 'system.ping', payload: {}, attempts: 2, lastError: 'connect ECONNREFUSED 127.0.0.1:6379', availableAt: new Date(Date.now() + 10_000) },
        { id: uuid(4), orgId: ORG, topic: 'reservation.created', payload: { propertyId: PROPERTY, reservationId: uuid(903) }, availableAt: new Date(Date.now() - 3_000), dispatchedAt: new Date() },
      ]);
      await seedJob({ key: uuid(4), orgId: ORG, topic: 'reservation.created', status: 'succeeded', attempts: 1, finishedAt: new Date() });
      await seedJob({ key: uuid(5), orgId: ORG, status: 'dead', attempts: 5, lastError: 'Chromium crashed' });
      await seedJob({ key: uuid(6), orgId: ORG, status: 'running', attempts: 1, updatedAt: new Date(Date.now() - 20 * 60_000) });
      await seedJob({ key: 'repeat:night_audit.tick:1765584000000', topic: 'night_audit.tick', payload: {}, status: 'succeeded', attempts: 1, finishedAt: new Date() });
    });

    it('summarises the outbox, job_run, topics and schedulers', async () => {
      h.broker.snapshot = async () => ({
        redis: { ok: true, endpoint: '127.0.0.1:6379/0', latencyMs: 0.4, version: '7.4.1', uptimeSeconds: 3600, usedMemory: '1.2M', maxMemory: null, clients: 4, evictionPolicy: 'noeviction' },
        queues: [],
        schedulers: [{ id: 'night_audit.tick', queue: 'night-audit', pattern: '* * * * *', tz: 'UTC', next: Date.UTC(2026, 11, 13, 4, 16) }],
      });
      const overview = await queueOverview(await requirePlatform());

      expect(overview.outbox).toMatchObject({ pending: 3, due: 1, waiting: 1, failing: 1, dispatchedLastHour: 1, lastRelayError: 'connect ECONNREFUSED 127.0.0.1:6379' });
      expect(overview.outbox.oldestDueSeconds).toBeGreaterThanOrEqual(110);
      expect(overview.outbox.p95LagSeconds).toBeGreaterThanOrEqual(2);
      expect(overview.jobs).toEqual({ running: 1, succeeded: 2, failed: 0, dead: 1, stuck: 1 });
      expect(overview.topics.find(topic => topic.topic === 'invoice.render_pdf')?.last24h).toEqual({ succeeded: 0, failed: 0, dead: 1, running: 1 });

      const tick = overview.schedulers.find(scheduler => scheduler.id === 'night_audit.tick')!;

      expect(tick).toMatchObject({ registered: true, nextRunAt: '2026-12-13T04:16:00.000Z', lastRun: { status: 'succeeded' } });
      expect(overview.schedulers.find(scheduler => scheduler.id === 'payments.poll')).toMatchObject({ registered: false, lastRun: null });
    });

    it('does not claim schedulers are missing when Redis is unreadable', async () => {
      h.broker.snapshot = async () => ({ redis: { ok: false, endpoint: '127.0.0.1:6379/0', error: 'ECONNREFUSED' }, queues: [], schedulers: null });
      const overview = await queueOverview(await requirePlatform());

      expect(overview.redis.ok).toBe(false);
      expect(overview.schedulers.every(scheduler => scheduler.registered === null)).toBe(true);
    });

    it('filters job_run by status, stuck, topic, org and text, newest change first', async () => {
      const ctx = await requirePlatform();
      const keys = async (params: Record<string, string>) => {
        const result = await inspect(ctx, parseFilters(params));
        return result.tab === 'jobs' ? result.rows.map(row => row.key) : [];
      };

      expect(await keys({})).toHaveLength(4);
      expect(await keys({ status: 'dead' })).toEqual([uuid(5)]);
      expect(await keys({ status: 'stuck' })).toEqual([uuid(6)]);
      expect(await keys({ topic: 'night_audit.tick' })).toEqual(['repeat:night_audit.tick:1765584000000']);
      expect((await keys({ org: ORG })).sort()).toEqual([uuid(4), uuid(5), uuid(6)].sort());
      expect(await keys({ q: 'chromium' })).toEqual([uuid(5)]);
      expect(await keys({ q: uuid(903).slice(-6) })).toEqual([]); // the reservation id is in outbox, not job_run payload
      expect(await keys({ status: 'bogus', topic: 'not.a.topic' })).toHaveLength(4); // unknown filters are dropped

      const [stuck] = (await inspect(ctx, parseFilters({ status: 'stuck' }))).rows as { relayed: boolean; stuck: boolean; orgName: string | null; maxAttempts: number | null }[];

      expect(stuck).toMatchObject({ stuck: true, relayed: false, orgName: 'Himalaya Hotels', maxAttempts: 5 });

      const [relayed] = (await inspect(ctx, parseFilters({ topic: 'reservation.created' }))).rows as { relayed: boolean }[];

      expect(relayed?.relayed).toBe(true);
    });

    it('pages job_run with a keyset cursor', async () => {
      await db().insert(jobRun).values(Array.from({ length: PAGE_SIZE + 5 }, (_, n) => ({
        idempotencyKey: uuid(1000 + n),
        topic: 'system.ping',
        payload: {},
        status: 'succeeded' as const,
        updatedAt: sql`now() - make_interval(secs => ${n + 60})`,
      })));
      const ctx = await requirePlatform();
      const first = await inspect(ctx, parseFilters({ topic: 'system.ping' }));

      expect(first.rows).toHaveLength(PAGE_SIZE);
      expect(first.next).not.toBeNull();

      const second = await inspect(ctx, parseFilters({ topic: 'system.ping', after: first.next! }));

      expect(second.rows).toHaveLength(5);
      expect(second.next).toBeNull();

      const seen = [...first.rows, ...second.rows].map(row => ('key' in row ? row.key : row.id));

      expect(new Set(seen).size).toBe(PAGE_SIZE + 5);
    });

    it('lists pending outbox rows in relay order, by state', async () => {
      const ctx = await requirePlatform();
      const ids = async (params: Record<string, string>) => (await inspect(ctx, parseFilters({ tab: 'outbox', ...params }))).rows.map(row => ('id' in row ? row.id : row.key));

      expect(await ids({})).toEqual([uuid(1), uuid(3), uuid(2)]);
      expect(await ids({ state: 'due' })).toEqual([uuid(1)]);
      expect(await ids({ state: 'waiting' })).toEqual([uuid(2)]);
      expect(await ids({ state: 'failing' })).toEqual([uuid(3)]);
      expect(await ids({ q: 'ECONNREFUSED' })).toEqual([uuid(3)]);

      expect(await inspectorOrgs(ctx)).toEqual([{ id: ORG, name: 'Himalaya Hotels' }]);
    });
  });

  describe('retry', () => {
    beforeEach(async () => {
      await db().insert(outbox).values({ id: uuid(10), orgId: ORG, topic: 'invoice.render_pdf', payload: { propertyId: PROPERTY, invoiceId: uuid(901) }, dispatchedAt: sql`now()`, attempts: 1, lastError: 'old' });
      await seedJob({ key: uuid(10), orgId: ORG, status: 'dead', attempts: 5, lastError: 'Chromium crashed' });
      await seedJob({ key: 'repeat:payments.poll:1', topic: 'payments.poll', payload: {}, status: 'dead', attempts: 3, lastError: 'timeout' });
      await seedJob({ key: uuid(11), orgId: ORG, status: 'succeeded', attempts: 1 });
    });

    it('re-arms a relayed job Redis no longer holds, under the same key, and audits it', async () => {
      const result = await retryQueueJobs({ input: { keys: [uuid(10), 'repeat:payments.poll:1', uuid(11)] } });

      expect(result).toEqual({ ok: true, data: [
        { key: uuid(10), outcome: 'relay' },
        { key: 'repeat:payments.poll:1', outcome: 'gone' },
        { key: uuid(11), outcome: 'skipped' },
      ] });
      expect(h.broker.revive).toHaveBeenCalledWith('exports', uuid(10));
      expect(h.broker.revive).toHaveBeenCalledWith('payments', 'repeat:payments.poll:1');

      const [row] = await db().select().from(outbox).where(eq(outbox.id, uuid(10)));

      expect(row).toMatchObject({ dispatchedAt: null, attempts: 0, lastError: null });

      const runs = await db().select().from(jobRun);

      expect(runs.find(run => run.idempotencyKey === uuid(10))).toMatchObject({ status: 'failed', attempts: 0, lastError: 'Chromium crashed' });
      expect(runs.find(run => run.idempotencyKey === 'repeat:payments.poll:1')).toMatchObject({ status: 'dead', attempts: 3 });

      const audits = await db().select().from(auditLog).where(eq(auditLog.action, 'queue.retry'));

      expect(audits).toHaveLength(3);
      expect(audits.every(audit => audit.orgId === null && audit.actorType === 'support' && audit.actorUserId === 'user_staff')).toBe(true);
      expect(audits.find(audit => audit.entityId === uuid(10))).toMatchObject({ before: { status: 'dead', attempts: 5 }, after: { outcome: 'relay' } });
    });

    it('revives a job Redis still holds in place, leaving the outbox row sent', async () => {
      h.broker.revive = vi.fn(async () => 'revived');
      const result = await retryQueueJobs({ input: { keys: [uuid(10), 'repeat:payments.poll:1'] } });

      expect(result).toEqual({ ok: true, data: [{ key: uuid(10), outcome: 'revived' }, { key: 'repeat:payments.poll:1', outcome: 'revived' }] });

      const [row] = await db().select().from(outbox).where(eq(outbox.id, uuid(10)));

      expect(row?.dispatchedAt).not.toBeNull();

      const runs = await db().select().from(jobRun).where(eq(jobRun.status, 'failed'));

      expect(runs.map(run => run.attempts)).toEqual([0, 0]);
    });

    it('refuses while Redis is unreachable and changes nothing', async () => {
      h.broker.ping = async () => false;
      const result = await retryQueueJobs({ input: { keys: [uuid(10)] } });

      expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { redis: ['unreachable'] } } });

      const [run] = await db().select().from(jobRun).where(eq(jobRun.idempotencyKey, uuid(10)));

      expect(run?.status).toBe('dead');
      expect(await db().select().from(auditLog)).toHaveLength(0);
    });

    it('is superadmin only: support is denied and audited, anyone else is refused', async () => {
      signIn('support');

      expect(await retryQueueJobs({ input: { keys: [uuid(10)] } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await runQueueScheduler({ input: { id: 'payments.poll' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

      const denied = await db().select().from(auditLog);

      expect(denied.map(audit => [audit.action, audit.outcome, audit.reason])).toEqual([
        ['platform.queue.manage', 'denied', 'queue.retry'],
        ['platform.queue.manage', 'denied', 'queue.scheduler_run'],
      ]);

      signIn(null);

      expect(await retryQueueJobs({ input: { keys: [uuid(10)] } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select().from(auditLog)).toHaveLength(2);
      expect(h.broker.revive).not.toHaveBeenCalled();
    });

    it('validates its input', async () => {
      expect(await retryQueueJobs({ input: { keys: [] } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
      expect(await runQueueScheduler({ input: { id: 'drop.everything' } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
      expect(await dispatchOutboxNow({ input: { ids: ['not-a-uuid'] } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    });
  });

  it('runs a scheduler now through the outbox, once per minute', async () => {
    const first = await runQueueScheduler({ input: { id: 'night_audit.tick' } });
    const second = await runQueueScheduler({ input: { id: 'night_audit.tick' } });

    expect(first).toEqual({ ok: true, data: { queued: true, topic: 'night_audit.tick' } });
    expect(second).toEqual({ ok: true, data: { queued: false, topic: 'night_audit.tick' } });

    const rows = await db().select().from(outbox).where(and(eq(outbox.topic, 'night_audit.tick'), isNull(outbox.orgId)));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ payload: {}, dispatchedAt: null });
    expect(rows[0]!.dedupeKey).toMatch(/^manual:night_audit\.tick:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(await db().select().from(auditLog).where(eq(auditLog.action, 'queue.scheduler_run'))).toHaveLength(2);
  });

  it('makes waiting outbox rows due now, leaving due and sent rows alone', async () => {
    await db().insert(outbox).values([
      { id: uuid(20), topic: 'system.ping', payload: {}, attempts: 3, availableAt: sql`now() + interval '5 minutes'` },
      { id: uuid(21), topic: 'system.ping', payload: {} },
      { id: uuid(22), topic: 'system.ping', payload: {}, availableAt: sql`now() + interval '5 minutes'`, dispatchedAt: sql`now()` },
    ]);
    const result = await dispatchOutboxNow({ input: { ids: [uuid(20), uuid(21), uuid(22)] } });

    expect(result).toEqual({ ok: true, data: { released: 1 } });

    const [waiting] = await db().select({ due: sql<boolean>`${outbox.availableAt} <= now()`, attempts: outbox.attempts }).from(outbox).where(eq(outbox.id, uuid(20)));

    expect(waiting).toEqual({ due: true, attempts: 3 });

    const [audit] = await db().select().from(auditLog).where(eq(auditLog.action, 'queue.dispatch_now'));

    expect(audit?.after).toEqual({ requested: 3, released: [uuid(20)] });
  });
});
