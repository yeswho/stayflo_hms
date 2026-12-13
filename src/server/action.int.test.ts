import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from './tx';
import * as Sentry from '@sentry/nextjs';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod';
import { auditLog, idempotencyKey, organization, orgMember, property } from '@/models/Schema';
import { action } from './action';
import { DomainError } from './errors';
import { systemTransaction, tenantTransaction } from './tx';

// The real pipeline against PGlite: only Clerk's auth() and the app's DB binding are replaced.
const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG_A = 'org_a';
const ORG_B = 'org_b';
const ADMIN_A = { userId: 'user_admin', orgId: ORG_A, orgRole: 'org:admin' };

const handlerCalls = vi.fn();

const renameProperty = action(
  {
    name: 'property.rename',
    scope: 'property',
    permission: 'property.settings.manage',
    input: z.object({ name: z.string().trim().min(2) }),
    idempotent: true,
  },
  async ({ ctx, tx, input, audit }) => {
    handlerCalls();
    const [before] = await tx.select({ name: property.name }).from(property).where(eq(property.id, ctx.propertyId));
    const [after] = await tx
      .update(property)
      .set({ name: input.name })
      .where(eq(property.id, ctx.propertyId))
      .returning({ id: property.id, name: property.name });
    await audit({ action: 'property.rename', entityType: 'property', entityId: ctx.propertyId, before, after });
    return after!;
  },
);

const refundPayment = action(
  { name: 'payment.refund', scope: 'property', permission: 'payment.refund', input: z.object({}) },
  async ({ audit }) => {
    handlerCalls();
    await audit({ action: 'payment.refund' });
    return 'refunded';
  },
);

const listMembers = action(
  { name: 'staff.list', scope: 'org', permission: 'staff.manage', input: z.object({}) },
  async ({ tx, audit }) => {
    handlerCalls();
    await audit({ action: 'staff.list' });
    // No WHERE on purpose: RLS limits it to the session's organization
    return tx.select({ orgId: orgMember.orgId, userId: orgMember.userId }).from(orgMember);
  },
);

const renameWithoutAudit = action(
  { name: 'property.rename_silently', scope: 'property', permission: 'property.settings.manage', input: z.object({ name: z.string() }) },
  async ({ ctx, tx, input }) => {
    await tx.update(property).set({ name: input.name }).where(eq(property.id, ctx.propertyId));
    return 'done';
  },
);

const failAfterWrite = action(
  { name: 'property.rename_then_fail', scope: 'property', permission: 'property.settings.manage', input: z.object({ name: z.string() }) },
  async ({ ctx, tx, input, audit }) => {
    await tx.update(property).set({ name: input.name }).where(eq(property.id, ctx.propertyId));
    await audit({ action: 'property.rename' });
    throw new DomainError('CONFLICT', 'Business rule says no.');
  },
);

const createDuplicateProperty = action(
  { name: 'property.create', scope: 'org', permission: 'property.settings.manage', input: z.object({ slug: z.string() }) },
  async ({ ctx, tx, input, audit }) => {
    await audit({ action: 'property.create' });
    await tx.insert(property).values({ orgId: ctx.orgId, slug: input.slug, name: 'Dup', currentBusinessDate: '2026-12-07' });
    return 'created';
  },
);

let serializationFailures = 0;
const flakyAction = action(
  { name: 'property.flaky', scope: 'property', permission: 'property.settings.manage', input: z.object({}) },
  async ({ audit }) => {
    handlerCalls();
    if (serializationFailures-- > 0) {
      throw Object.assign(new Error('could not serialize access'), { code: '40001' });
    }
    await audit({ action: 'property.flaky' });
    return 'ok';
  },
);

describe('action()', () => {
  let propertyA: string;
  let propertyB: string;

  const db = () => h.testDb!.db;
  const callA = (input: unknown, extra: { idempotencyKey?: string; propertyId?: string; propertySlug?: string } = {}) =>
    ({ input, propertySlug: 'kathmandu', propertyId: propertyA, ...extra });
  const nameOfA = async () => (await db().select({ name: property.name }).from(property).where(eq(property.id, propertyA)))[0]?.name;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.session = ADMIN_A;
    handlerCalls.mockClear();
    vi.mocked(Sentry.captureException).mockClear();
    serializationFailures = 0;

    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([
        { id: ORG_A, name: 'A', clerkUpdatedAt: 0 },
        { id: ORG_B, name: 'B', clerkUpdatedAt: 0 },
      ]);
      await tx.insert(orgMember).values([
        { orgId: ORG_A, userId: 'user_admin', clerkMembershipId: 'm1', clerkRole: 'org:admin', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
        { orgId: ORG_B, userId: 'user_b', clerkMembershipId: 'm2', clerkRole: 'org:admin', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG_A, slug: 'kathmandu', name: 'Hotel A', currentBusinessDate: '2026-12-07' },
        { orgId: ORG_B, slug: 'kathmandu', name: 'Hotel B', currentBusinessDate: '2026-12-07' },
      ]).returning({ id: property.id, orgId: property.orgId });
      propertyA = rows.find(r => r.orgId === ORG_A)!.id;
      propertyB = rows.find(r => r.orgId === ORG_B)!.id;
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('runs the handler and records an audit entry with actor, property and request id', async () => {
    const result = await renameProperty(callA({ name: '  Hotel Everest ' }, { idempotencyKey: crypto.randomUUID() }));

    expect(result).toEqual({ ok: true, data: { id: propertyA, name: 'Hotel Everest' } });

    const audits = await db().select().from(auditLog);

    expect(audits).toEqual([expect.objectContaining({
      orgId: ORG_A,
      propertyId: propertyA,
      actorUserId: 'user_admin',
      actorType: 'user',
      impersonatorUserId: null,
      action: 'property.rename',
      outcome: 'succeeded',
      before: { name: 'Hotel A' },
      after: { id: propertyA, name: 'Hotel Everest' },
      requestId: expect.any(String),
    })]);
  });

  it('refuses every write while the group is suspended, and lets it through again once reactivated', async () => {
    await systemTransaction(db(), tx => tx.update(organization).set({ status: 'suspended', suspendedAt: new Date(), suspendedBy: 'user_support' }).where(eq(organization.id, ORG_A)));

    expect(await renameProperty(callA({ name: 'Hotel Everest' }, { idempotencyKey: crypto.randomUUID() }))).toMatchObject({ ok: false, error: { code: 'TENANT_SUSPENDED' } });
    expect(handlerCalls).not.toHaveBeenCalled();
    expect((await db().select({ name: property.name }).from(property).where(eq(property.id, propertyA)))[0]!.name).toBe('Hotel A');
    expect(await listMembers({ input: {} })).toMatchObject({ ok: false, error: { code: 'TENANT_SUSPENDED' } });

    await systemTransaction(db(), tx => tx.update(organization).set({ status: 'active', suspendedAt: null }).where(eq(organization.id, ORG_A)));

    expect(await renameProperty(callA({ name: 'Hotel Everest' }, { idempotencyKey: crypto.randomUUID() }))).toMatchObject({ ok: true });
  });

  it('never lets the app role change its own organization\'s status', async () => {
    await expect(tenantTransaction(db(), { orgId: ORG_A }, tx => tx.update(organization).set({ status: 'suspended' }).where(eq(organization.id, ORG_A))))
      .rejects
      .toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
    await expect(tenantTransaction(db(), { orgId: ORG_A }, tx => tx.update(organization).set({ name: 'Renamed' }).where(eq(organization.id, ORG_A)))).resolves.toBeDefined();
  });

  it('returns UNAUTHENTICATED without a session and NO_ORGANIZATION without an active org', async () => {
    h.session = {};

    expect(await renameProperty(callA({ name: 'x' }))).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });

    h.session = { userId: 'user_admin' };

    expect(await renameProperty(callA({ name: 'x' }))).toMatchObject({ ok: false, error: { code: 'NO_ORGANIZATION' } });
    expect(handlerCalls).not.toHaveBeenCalled();
  });

  it('returns VALIDATION_ERROR with field errors and writes nothing', async () => {
    const result = await renameProperty(callA({ name: 'x' }, { idempotencyKey: crypto.randomUUID() }));

    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { name: [expect.any(String)] } } });
    expect(handlerCalls).not.toHaveBeenCalled();
    expect(await nameOfA()).toBe('Hotel A');
  });

  it('returns FORBIDDEN and records the denied attempt', async () => {
    h.session = { userId: 'user_member', orgId: ORG_A, orgRole: 'org:member' };

    const result = await listMembers({ input: {} });

    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(handlerCalls).not.toHaveBeenCalled();
    expect(await db().select().from(auditLog)).toEqual([
      expect.objectContaining({ orgId: ORG_A, actorUserId: 'user_member', action: 'staff.manage', outcome: 'denied', reason: 'staff.list' }),
    ]);
  });

  it('denies a property to a non-admin without a property grant', async () => {
    h.session = { userId: 'user_member', orgId: ORG_A, orgRole: 'org:member' };

    expect(await renameProperty(callA({ name: 'Nope' }))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('blocks refunds while support is impersonating, and audits it as support', async () => {
    h.session = { ...ADMIN_A, actor: { sub: 'user_support' } };

    const result = await refundPayment(callA({}));

    expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(handlerCalls).not.toHaveBeenCalled();
    expect(await db().select().from(auditLog)).toEqual([
      expect.objectContaining({ actorType: 'support', impersonatorUserId: 'user_support', action: 'payment.refund', outcome: 'denied' }),
    ]);
  });

  it('records the impersonator on writes support is allowed to make', async () => {
    h.session = { ...ADMIN_A, actor: { sub: 'user_support' } };

    await renameProperty(callA({ name: 'Fixed by support' }, { idempotencyKey: crypto.randomUUID() }));

    expect(await db().select().from(auditLog)).toEqual([
      expect.objectContaining({ actorUserId: 'user_admin', actorType: 'support', impersonatorUserId: 'user_support' }),
    ]);
  });

  it('replays the stored result for a repeated idempotency key without running the handler again', async () => {
    const key = crypto.randomUUID();
    const first = await renameProperty(callA({ name: 'Hotel Everest' }, { idempotencyKey: key }));
    const second = await renameProperty(callA({ name: 'Something else' }, { idempotencyKey: key }));

    expect(second).toEqual(first);
    expect(handlerCalls).toHaveBeenCalledTimes(1);
    expect(await nameOfA()).toBe('Hotel Everest');
    expect(await db().select().from(auditLog)).toHaveLength(1);
    expect(await db().select().from(idempotencyKey)).toEqual([
      expect.objectContaining({ orgId: ORG_A, key, userId: 'user_admin', action: 'property.rename' }),
    ]);
  });

  it('refuses an idempotency key reused by another user', async () => {
    const key = crypto.randomUUID();
    await renameProperty(callA({ name: 'Hotel Everest' }, { idempotencyKey: key }));
    h.session = { ...ADMIN_A, userId: 'user_other_admin' };

    expect(await renameProperty(callA({ name: 'Other' }, { idempotencyKey: key }))).toMatchObject({
      ok: false,
      error: { code: 'IDEMPOTENCY_KEY_REUSED' },
    });
  });

  it('requires a UUID idempotency key on idempotent actions', async () => {
    expect(await renameProperty(callA({ name: 'Hotel Everest' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await renameProperty(callA({ name: 'Hotel Everest' }, { idempotencyKey: 'abc' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('returns TENANT_CHANGED when the page\'s property belongs to another org (stale tab after an org switch)', async () => {
    // The tab was rendered for org B's "kathmandu"; the session has since switched to org A, which has its own "kathmandu".
    const result = await renameProperty(callA({ name: 'Wrong hotel' }, { propertyId: propertyB, idempotencyKey: crypto.randomUUID() }));

    expect(result).toMatchObject({ ok: false, error: { code: 'TENANT_CHANGED' } });
    expect(handlerCalls).not.toHaveBeenCalled();
    expect(await nameOfA()).toBe('Hotel A');
  });

  it('returns NOT_FOUND for a slug that does not exist in the session\'s org', async () => {
    expect(await renameProperty(callA({ name: 'x' }, { propertySlug: 'pokhara' }))).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('limits org-scoped reads to the session\'s organization through RLS', async () => {
    const result = await listMembers({ input: {} });

    expect(result).toEqual({ ok: true, data: [{ orgId: ORG_A, userId: 'user_admin' }] });
  });

  it('rolls back and returns INTERNAL when a handler records no audit entry', async () => {
    const result = await renameWithoutAudit(callA({ name: 'Unaudited' }));

    expect(result).toMatchObject({ ok: false, error: { code: 'INTERNAL', requestId: expect.any(String) } });
    expect(await nameOfA()).toBe('Hotel A');
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it('rolls back every write when the handler throws a DomainError', async () => {
    const result = await failAfterWrite(callA({ name: 'Half done' }));

    expect(result).toMatchObject({ ok: false, error: { code: 'CONFLICT', message: 'Business rule says no.' } });
    expect(await nameOfA()).toBe('Hotel A');
    expect(await db().select().from(auditLog)).toEqual([]);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  it('translates a unique violation into CONFLICT', async () => {
    expect(await createDuplicateProperty({ input: { slug: 'kathmandu' } })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('retries the whole transaction after a serialization failure', async () => {
    serializationFailures = 1;

    expect(await flakyAction(callA({}))).toEqual({ ok: true, data: 'ok' });
    expect(handlerCalls).toHaveBeenCalledTimes(2);
  });
});
