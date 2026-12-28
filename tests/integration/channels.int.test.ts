import type { TestDb } from '@tests/support/db';
import type { Http } from '@/features/channels/providers/types';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { randomBytes } from 'node:crypto';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectChannel, disconnectChannel, refreshChannelCatalog, saveChannelMapping, setChannelStatus, testChannel } from '@/features/channels/actions';
import { connectChannel as connectChannelService } from '@/features/channels/service/connections';
import { refreshCatalog } from '@/features/channels/service/mappings';
import { auditLog, channelConnection, channelMapping, organization, orgMember, property, propertyMember, propertySecret, ratePlan, roomType } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// Channel connections end to end (Units 9.1–9.2, ADR-030): connect after the partner says yes, never store a
// key the partner refused, keep the key out of reach and out of the audit, check again, disconnect; read
// the partner's catalogue, map it, and start or pause syncing.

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
  const ids = { dlx: '', ste: '', old: '', bar: '', nrf: '', gone: '', orphan: '' };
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
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
        { orgId: ORG, propertyId, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
        { orgId: ORG, propertyId, code: 'OLD', name: 'Old wing', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, isActive: false },
      ]).returning({ id: roomType.id });
      Object.assign(ids, { dlx: types[0]!.id, ste: types[1]!.id, old: types[2]!.id });
      const policy = { type: 'non_refundable' } as const;
      const [bar, gone] = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId, code: 'BAR', name: 'Best available', cancellationPolicy: policy },
        { orgId: ORG, propertyId, code: 'GONE', name: 'Retired', cancellationPolicy: policy, isActive: false },
      ]).returning({ id: ratePlan.id });
      const [nrf, orphan] = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId, code: 'NRF', name: 'Non-refundable', cancellationPolicy: policy, parentId: bar!.id, derivation: 'percent', derivationValue: -1000n },
        { orgId: ORG, propertyId, code: 'ORPHAN', name: 'Child of retired', cancellationPolicy: policy, parentId: gone!.id, derivation: 'percent', derivationValue: -1000n },
      ]).returning({ id: ratePlan.id });
      Object.assign(ids, { bar: bar!.id, gone: gone!.id, nrf: nrf!.id, orphan: orphan!.id });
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

    it('reads Channex rooms and rates, and refuses a rate in another currency', async () => {
      const { id } = await connect({ apiKey: KEY }, channexAnswers({ status: 200, body: { data: { type: 'property', id: CHANNEX_ID, attributes: { title: 'x', currency: 'NPR' } } } }));
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      const http = vi.fn<Http>()
        .mockResolvedValueOnce(json({ data: [{ type: 'room_type', id: 'ch-dbl', attributes: { title: 'Double', default_occupancy: 2, count_of_rooms: 4 }, relationships: { property: { data: { id: CHANNEX_ID } } } }], meta: { page: 1, limit: 100, total: 1 } }))
        .mockResolvedValueOnce(json({ data: [{ type: 'rate_plan', id: 'ch-dbl-bar', attributes: { title: 'BAR', currency: 'INR', options: [{ occupancy: 2 }] }, relationships: { room_type: { data: { id: 'ch-dbl' } }, property: { data: { id: CHANNEX_ID } } } }], meta: { page: 1, limit: 100, total: 1 } }));
      const tenant = await ctx();

      expect(await tenantTransaction(db(), tenant, tx => refreshCatalog(tenant, tx, id, audit, http))).toMatchObject({ rooms: 1, rates: 1 });
      expect(http.mock.calls[0]![1]!.headers).toMatchObject({ 'user-api-key': KEY });
      expect(await call(saveChannelMapping, { connectionId: id, rooms: [{ channelRoomCode: 'ch-dbl', roomTypeId: ids.dlx }], rates: [{ channelRateCode: 'ch-dbl-bar', ratePlanId: ids.bar, occupancy: 2, markupBps: 0, active: true }] }))
        .toMatchObject({ ok: false, error: { fieldErrors: { 'rates.0.ratePlanId': ['currency_mismatch'] } } });

      // A partner outage while reading is a conflict, and the stored catalogue stays
      const down = vi.fn<Http>().mockRejectedValue(new TypeError('fetch failed'));

      await expect(tenantTransaction(db(), tenant, tx => refreshCatalog(tenant, tx, id, audit, down))).rejects.toMatchObject({ code: 'CONFLICT', fieldErrors: { catalog: ['unavailable'] } });
    });

    it('needs ENCRYPTION_KEY to save a key', async () => {
      vi.stubEnv('ENCRYPTION_KEY', '');

      await expect(connect({ apiKey: KEY }, channexAnswers({ status: 200, body: {} }))).rejects.toMatchObject({ code: 'CONFLICT', fieldErrors: { apiKey: ['no_encryption'] } });
    });
  });

  describe('mapping (Unit 9.2)', () => {
    const connectFake = async () => (await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: '' })).data.id as string;
    const rate = (channelRateCode: string, ratePlanId: string | null, occupancy = 2, extra = {}) => ({ channelRateCode, ratePlanId, occupancy, markupBps: 0, active: true, ...extra });
    const full = (connectionId: string) => ({
      connectionId,
      rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-twn', roomTypeId: null }, { channelRoomCode: 'fake-ste', roomTypeId: ids.ste }],
      rates: [rate('fake-dbl-bar', ids.bar, 2, { markupBps: 1500 }), rate('fake-dbl-nrf', ids.nrf), rate('fake-twn-bar', null), rate('fake-ste-bar', ids.bar, 3, { active: false })],
    });
    const rows = (connectionId: string) => db().select().from(channelMapping).where(eq(channelMapping.connectionId, connectionId));

    it('reads the catalogue, saves a mapping, and starts and pauses syncing', async () => {
      const id = await connectFake();

      expect(await call(saveChannelMapping, full(id))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { catalog: ['no_catalog'] } } });
      expect(await call(refreshChannelCatalog, { connectionId: id })).toMatchObject({ ok: true, data: { rooms: 3, rates: 4 } });
      // Nothing mapped yet: syncing can't start
      expect(await call(setChannelStatus, { connectionId: id, status: 'active' })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['needs_mapping'] } } });

      expect(await call(saveChannelMapping, full(id))).toMatchObject({ ok: true, data: { rooms: 2, rates: 3, sellable: 2 } });
      expect(await rows(id)).toEqual(expect.arrayContaining([
        expect.objectContaining({ channelRoomCode: 'fake-dbl', channelRateCode: null, roomTypeId: ids.dlx, ratePlanId: null }),
        expect.objectContaining({ channelRoomCode: 'fake-dbl', channelRateCode: 'fake-dbl-bar', roomTypeId: ids.dlx, ratePlanId: ids.bar, occupancy: 2, markupBps: 1500, active: true }),
        expect.objectContaining({ channelRoomCode: 'fake-ste', channelRateCode: 'fake-ste-bar', roomTypeId: ids.ste, occupancy: 3, active: false }),
      ]));

      expect(await call(setChannelStatus, { connectionId: id, status: 'active' })).toMatchObject({ ok: true, data: { status: 'active' } });

      // A syncing connection keeps at least one sold rate
      const empty = { ...full(id), rates: full(id).rates.map(r => ({ ...r, ratePlanId: null })) };

      expect(await call(saveChannelMapping, empty)).toMatchObject({ ok: false, error: { fieldErrors: { rates: ['needs_mapping'] } } });
      expect(await call(setChannelStatus, { connectionId: id, status: 'paused' })).toMatchObject({ ok: true, data: { status: 'paused' } });
      expect(await call(saveChannelMapping, empty)).toMatchObject({ ok: true, data: { rates: 0 } });
      expect(await call(setChannelStatus, { connectionId: id, status: 'paused' })).toMatchObject({ ok: false, error: { fieldErrors: { status: ['not_active'] } } });

      const audited = await db().select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, id));

      expect(audited.map(a => a.action)).toEqual(expect.arrayContaining(['channel.refresh_catalog', 'channel.save_mapping', 'channel.set_status']));
    });

    it('refuses a mapping that can\'t be priced or would sell rooms twice, saving nothing', async () => {
      const id = await connectFake();
      await call(refreshChannelCatalog, { connectionId: id });
      const bad = {
        connectionId: id,
        rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-twn', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-ste', roomTypeId: ids.old }],
        rates: [rate('fake-dbl-bar', ids.orphan), rate('fake-dbl-nrf', ids.gone), rate('fake-twn-bar', null), rate('fake-ste-bar', ids.bar, 1)],
      };

      expect(await call(saveChannelMapping, bad)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: {
        'rooms.1.roomTypeId': ['room_type_twice'],
        'rooms.2.roomTypeId': ['room_type_inactive'],
        'rates.0.ratePlanId': ['parent_not_pushable'],
        'rates.1.ratePlanId': ['plan_inactive'],
        'rates.3.occupancy': ['occupancy_not_offered'],
      } } });
      expect(await rows(id)).toEqual([]);
    });

    it('keeps a mapping whose code left the catalogue, as broken, until it is mapped again', async () => {
      const id = await connectFake();
      await call(refreshChannelCatalog, { connectionId: id });
      await call(saveChannelMapping, full(id));
      // The partner drops the suite and its rate
      await systemTransaction(db(), async (tx) => {
        const [row] = await tx.select({ catalog: channelConnection.catalog }).from(channelConnection).where(eq(channelConnection.id, id));
        const catalog = row!.catalog!;
        await tx.update(channelConnection).set({ catalog: { rooms: catalog.rooms.filter(r => r.code !== 'fake-ste'), rates: catalog.rates.filter(r => r.roomCode !== 'fake-ste') } }).where(eq(channelConnection.id, id));
      });
      const saved = await call(saveChannelMapping, { ...full(id), rooms: full(id).rooms.slice(0, 2), rates: full(id).rates.slice(0, 3) });

      expect(saved).toMatchObject({ ok: true, data: { rooms: 2, rates: 3, sellable: 2 } });
      expect((await rows(id)).filter(r => r.channelRoomCode === 'fake-ste')).toHaveLength(2);

      // Mapping the suite's room type to another channel room replaces the broken room row
      const moved = await call(saveChannelMapping, { ...full(id), rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-twn', roomTypeId: ids.ste }], rates: full(id).rates.slice(0, 3) });

      expect(moved).toMatchObject({ ok: true });
      expect((await rows(id)).filter(r => r.channelRoomCode === 'fake-ste').map(r => r.channelRateCode)).toEqual(['fake-ste-bar']);
    });
  });
});
