import type { TestDb } from '@tests/support/db';
import type { Http } from '@/features/channels/providers/types';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectChannel, disconnectChannel, testChannel } from '@/features/channels/actions';
import { connectChannel as connectChannelService } from '@/features/channels/service/connections';
import { auditLog, channelConnection, organization, orgMember, property, propertyMember, propertySecret } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Channel connections end to end (Unit 9.1, ADR-030): connect after the partner says yes, never store a
// key the partner refused, keep the key out of reach and out of the audit, check again, disconnect.

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_lakeside';
const CHANNEX_ID = '716305c4-561a-4561-a187-7f5b8aeb5920';
const KEY = 'channex_api_key_abcdef123456';
type Result = { ok: boolean; data?: any; error?: any };

describe('channel connections (Unit 9.1)', () => {
  const db = () => h.testDb!.db;
  let propertyId = '';
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId, idempotencyKey: crypto.randomUUID(), input });
  const channexAnswers = (property: { status: number; body: unknown }) => vi.fn<Http>().mockResolvedValue(new Response(JSON.stringify(property.body), { status: property.status }));

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    vi.stubEnv('ENCRYPTION_KEY', randomBytes(32).toString('base64'));
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Lakeside', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_fd'].map(userId => ({ orgId: ORG, userId, displayName: userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', currentBusinessDate: '2026-12-07' }).returning({ id: property.id });
      propertyId = p!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
      ]);
    });
    as('user_gm');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('connects the fake channel as a draft, checks it again and disconnects it, keeping the row', async () => {
    const connected = await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: '' });

    expect(connected).toMatchObject({ ok: true, data: { status: 'draft', partnerPropertyName: 'Fake channel · fake-demo' } });

    const id = connected.data.id as string;

    expect(await call(testChannel, { connectionId: id })).toMatchObject({ ok: true, data: { ok: true, status: 'draft' } });
    expect(await call(disconnectChannel, { connectionId: id })).toMatchObject({ ok: true });

    const [row] = await db().select().from(channelConnection).where(eq(channelConnection.id, id));

    expect(row).toMatchObject({ status: 'disconnected', lastError: null });
    expect(row!.disconnectedAt).toBeInstanceOf(Date);
    // Gone from the page, and a new connection can be made
    expect(await call(testChannel, { connectionId: id })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    expect(await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo-2', apiKey: '' })).toMatchObject({ ok: true });
    expect(await db().select({ id: channelConnection.id }).from(channelConnection)).toHaveLength(2);
  });

  it('records a failed check without throwing: an active connection turns error, and back when it works', async () => {
    const id = (await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: '' })).data.id as string;
    // Mapping (9.2) is what activates a connection; here the row is set directly
    await systemTransaction(db(), tx => tx.update(channelConnection).set({ status: 'active', partnerPropertyId: 'fake-unauthorized' }).where(eq(channelConnection.id, id)));

    expect(await call(testChannel, { connectionId: id })).toMatchObject({ ok: true, data: { ok: false, reason: 'unauthorized', status: 'error' } });
    expect((await db().select().from(channelConnection).where(eq(channelConnection.id, id)))[0]).toMatchObject({ status: 'error', lastError: 'unauthorized' });

    await systemTransaction(db(), tx => tx.update(channelConnection).set({ partnerPropertyId: 'fake-demo' }).where(eq(channelConnection.id, id)));

    expect(await call(testChannel, { connectionId: id })).toMatchObject({ ok: true, data: { ok: true, status: 'active' } });
    expect((await db().select().from(channelConnection).where(eq(channelConnection.id, id)))[0]).toMatchObject({ status: 'active', lastError: null });
  });

  it('refuses the fake channel in live mode, and a partner property the partner refuses', async () => {
    expect(await call(connectChannel, { provider: 'fake', testMode: false, partnerPropertyId: 'fake-demo', apiKey: '' })).toMatchObject({ ok: false, error: { fieldErrors: { testMode: ['test_only'] } } });
    expect(await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-not-found', apiKey: '' })).toMatchObject({ ok: false, error: { fieldErrors: { partnerPropertyId: ['not_found'] } } });
    expect(await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-unavailable', apiKey: '' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { provider: ['unavailable'] } } });
    expect(await db().select({ id: channelConnection.id }).from(channelConnection)).toEqual([]);
  });

  it('needs channel.manage: the front desk is refused and audited', async () => {
    as('user_fd');

    expect(await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: '' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const denied = await db().select({ action: auditLog.action, outcome: auditLog.outcome }).from(auditLog).where(eq(auditLog.outcome, 'denied'));

    expect(denied).toEqual([{ action: 'channel.manage', outcome: 'denied' }]);
  });

  describe('Channex, against a mocked HTTP layer', () => {
    const ctx = async () => {
      const resolved = await requireTenant('pokhara');
      return resolved;
    };
    const audit = vi.fn(async () => {});
    const connect = async (input: object, http: Http) => {
      const tenant = await ctx();
      return tenantTransaction(db(), tenant, tx => connectChannelService(tenant, tx, { provider: 'channex', testMode: true, partnerPropertyId: CHANNEX_ID, apiKey: null, ...input }, audit, http));
    };

    it('saves the key encrypted only after Channex accepts it, and never audits it', async () => {
      const ok = channexAnswers({ status: 200, body: { data: { type: 'property', id: CHANNEX_ID, attributes: { title: 'Pokhara on Channex', currency: 'NPR', timezone: 'Asia/Kathmandu' } } } });

      expect(await connect({ apiKey: KEY }, ok)).toMatchObject({ status: 'draft', partnerPropertyName: 'Pokhara on Channex' });

      const [secret] = await db().select().from(propertySecret).where(and(eq(propertySecret.propertyId, propertyId), eq(propertySecret.name, 'channex.credentials')));

      expect(secret!.ciphertext).not.toContain(KEY);
      expect(JSON.stringify(audit.mock.calls)).not.toContain(KEY);
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'channel.connect', after: expect.objectContaining({ keyReplaced: true }) }));

      // Changing the connection with a blank key reuses the stored one
      const again = channexAnswers({ status: 200, body: { data: { type: 'property', id: CHANNEX_ID, attributes: { title: 'Renamed', currency: 'NPR' } } } });

      expect(await connect({ testMode: true }, again)).toMatchObject({ partnerPropertyName: 'Renamed' });
      expect(again.mock.calls[0]![1]!.headers).toMatchObject({ 'user-api-key': KEY });
    });

    it('stores nothing when Channex refuses the key, or sells in another currency', async () => {
      const refused = channexAnswers({ status: 401, body: { errors: { code: 'unauthorized', title: 'Unauthorized' } } });

      await expect(connect({ apiKey: KEY }, refused)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', fieldErrors: { apiKey: ['unauthorized'] } });

      const rupees = channexAnswers({ status: 200, body: { data: { type: 'property', id: CHANNEX_ID, attributes: { title: 'x', currency: 'INR' } } } });

      await expect(connect({ apiKey: KEY }, rupees)).rejects.toMatchObject({ fieldErrors: { partnerPropertyId: ['currency_mismatch'] } });
      await expect(connect({}, rupees)).rejects.toMatchObject({ fieldErrors: { apiKey: ['required'] } });
      expect(await db().select({ id: propertySecret.id }).from(propertySecret)).toEqual([]);
      expect(await db().select({ id: channelConnection.id }).from(channelConnection)).toEqual([]);
    });

    it('needs ENCRYPTION_KEY to save a key', async () => {
      vi.stubEnv('ENCRYPTION_KEY', '');

      await expect(connect({ apiKey: KEY }, channexAnswers({ status: 200, body: {} }))).rejects.toMatchObject({ code: 'CONFLICT', fieldErrors: { apiKey: ['no_encryption'] } });
    });
  });
});
