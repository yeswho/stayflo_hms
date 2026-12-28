import type { TestDb } from '@tests/support/db';
import type { JobHandler } from '@/server/jobs';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectChannel, refreshChannelCatalog, resyncChannel, saveChannelMapping, setChannelStatus } from '@/features/channels/actions';
import { fakeChannelState, wipeFakeChannel } from '@/features/channels/providers/fake';
import { captureChange, PUSH_DEBOUNCE_MS, pushConnection } from '@/features/channels/service/ari';
import { setPrices, setRatePlanActive, setRestrictions } from '@/features/rates/actions';
import { cancelReservation, createReservation, createRoomBlock } from '@/features/reservations/actions';
import { channelAriDirty, channelConnection, channelSyncLog, guest, organization, orgMember, outbox, property, propertyMember, ratePlan, ratePrice, room, roomType, roomTypeInventory } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { HANDLERS } from '@/workers/registry';
import { runJob } from '@/workers/runJob';

// The ARI push end to end (Unit 9.3, ARCHITECTURE §7.5), against the fake channel: what StayFlo sells
// reaches the channel, changes are coalesced, values are computed at push time, a resync repairs a wiped
// channel, and refusals and failures show on the connection.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  duringPush: undefined as ((tx: DbExecutor) => Promise<void>) | undefined,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
// A hook into the push, after it read its dirty rows: stands in for a change committed meanwhile
vi.mock('@/features/rates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/rates')>();
  return { ...actual, ariGrid: async (...args: Parameters<typeof actual.ariGrid>) => {
    await h.duringPush?.(args[0]);
    return actual.ariGrid(...args);
  } };
});

const ORG = 'org_lakeside';
const TODAY = '2026-12-07';
const CHANNEL_TOPICS = ['ari.changed', 'channel.push', 'channel.resync'];
const NIGHTS = 10;

describe('ARI push (Unit 9.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { property: '', dlx: '', ste: '', bar: '', nrf: '', asha: '', room101: '', connection: '' };
  const scope = () => ({ orgId: ORG, propertyId: ids.property });
  const call = async (fn: unknown, input: object) => {
    const result = await (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: 'pokhara', propertyId: ids.property, idempotencyKey: crypto.randomUUID(), input });
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    return result.data;
  };
  const channel = () => fakeChannelState('fake-demo');
  const night = (n: number) => addDays(TODAY, n);
  const rate = (code: string, n: number) => channel().restrictions.get(`${code}|${night(n)}`);
  const logs = () => db().select().from(channelSyncLog).orderBy(asc(channelSyncLog.startedAt));
  const dirty = async () => (await db().select({ n: count() }).from(channelAriDirty))[0]!.n;

  let clock = 0;
  const realNow = Date.now.bind(Date);

  /** Delivers queued channel jobs as the worker would (relay → runJob), ignoring their delay, until none is left. */
  const drain = async () => {
    for (let round = 0; round < 50; round++) {
      // A queued job runs after its debounce window has closed; each round the clock moves on as the delay would
      clock += PUSH_DEBOUNCE_MS;
      const rows = await systemTransaction(db(), tx => tx.select().from(outbox).where(and(inArray(outbox.topic, CHANNEL_TOPICS), isNull(outbox.dispatchedAt))).orderBy(asc(outbox.createdAt)));
      if (rows.length === 0) {
        return;
      }
      for (const row of rows) {
        await systemTransaction(db(), tx => tx.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)));
        await runJob(db(), { id: row.id, topic: row.topic, orgId: row.orgId, payload: row.payload, maxAttempts: 3 }, HANDLERS[row.topic as keyof typeof HANDLERS] as JobHandler).catch(() => {});
      }
    }
    throw new Error('the channel jobs kept queueing');
  };
  const price = (from: number, amount: string, roomTypeIds = [ids.dlx], to = from) =>
    call(setPrices, { ratePlanId: ids.bar, roomTypeIds, from: night(from), to: night(to), weekdays: [0, 1, 2, 3, 4, 5, 6], change: { mode: 'set', amount, extraAdult: '1500', extraChild: '' } });
  const book = () => call(createReservation, { guestId: ids.asha, roomTypeId: ids.dlx, ratePlanId: ids.bar, arrival: TODAY, departure: night(2), adults: 2, children: 0, source: 'phone', guarantee: 'card', specialRequests: '', override: null });

  beforeAll(async () => {
    h.testDb = await createTestDb();
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clock);
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    wipeFakeChannel('fake-demo');
    h.duringPush = undefined;
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Lakeside', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values({ orgId: ORG, userId: 'user_gm', displayName: 'GM', clerkRole: 'org:member', clerkMembershipId: 'm_gm', clerkCreatedAt: 0, clerkUpdatedAt: 0 });
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.property = p!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.property, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' });
      const [dlx, ste] = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.property, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
        { orgId: ORG, propertyId: ids.property, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 },
      ]).returning({ id: roomType.id });
      Object.assign(ids, { dlx: dlx!.id, ste: ste!.id });
      const rooms = await tx.insert(room).values([
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.dlx, number: '101' },
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.dlx, number: '102' },
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.ste, number: '201' },
      ]).returning({ id: room.id });
      ids.room101 = rooms[0]!.id;
      await tx.insert(roomTypeInventory).values(Array.from({ length: NIGHTS }, (_, i) => [
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.dlx, stayDate: night(i), physical: 2 },
        { orgId: ORG, propertyId: ids.property, roomTypeId: ids.ste, stayDate: night(i), physical: 1 },
      ]).flat());
      const policy = { type: 'non_refundable' } as const;
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.property, code: 'BAR', name: 'Best available', cancellationPolicy: policy }).returning({ id: ratePlan.id });
      const [nrf] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.property, code: 'NRF', name: 'Non-refundable', cancellationPolicy: policy, parentId: bar!.id, derivation: 'percent', derivationValue: -1000n }).returning({ id: ratePlan.id });
      Object.assign(ids, { bar: bar!.id, nrf: nrf!.id });
      await tx.insert(ratePrice).values(Array.from({ length: NIGHTS }, (_, i) => [
        { orgId: ORG, propertyId: ids.property, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate: night(i), amountMinor: 10_000_00n, extraAdultMinor: 1_500_00n },
        { orgId: ORG, propertyId: ids.property, ratePlanId: ids.bar, roomTypeId: ids.ste, stayDate: night(i), amountMinor: 20_000_00n, extraAdultMinor: 2_000_00n },
      ]).flat());
      const [g] = await tx.insert(guest).values({ orgId: ORG, firstName: 'Asha', lastName: 'Gurung' }).returning({ id: guest.id });
      ids.asha = g!.id;
    });
    h.session = { userId: 'user_gm', orgId: ORG, orgRole: 'org:member' };
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  /** A fake connection, mapped (DLX: BAR +15 % and NRF; STE: BAR for 2 and 3 guests), started and drained. */
  const startSyncing = async () => {
    ids.connection = (await call(connectChannel, { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: '' })).id;
    await call(refreshChannelCatalog, { connectionId: ids.connection });
    await call(saveChannelMapping, {
      connectionId: ids.connection,
      rooms: [{ channelRoomCode: 'fake-dbl', roomTypeId: ids.dlx }, { channelRoomCode: 'fake-twn', roomTypeId: null }, { channelRoomCode: 'fake-ste', roomTypeId: ids.ste }],
      rates: [
        { channelRateCode: 'fake-dbl-bar', ratePlanId: ids.bar, occupancy: 2, markupBps: 1500, active: true },
        { channelRateCode: 'fake-dbl-nrf', ratePlanId: ids.nrf, occupancy: 2, markupBps: 0, active: true },
        { channelRateCode: 'fake-twn-bar', ratePlanId: null, occupancy: 2, markupBps: 0, active: true },
        { channelRateCode: 'fake-ste-bar', ratePlanId: ids.bar, occupancy: 3, markupBps: 0, active: true },
      ],
    });
    await call(setChannelStatus, { connectionId: ids.connection, status: 'active' });
    await drain();
  };

  it('starting sends the whole window: availability, prices with markup per occupancy, closed where unpriced', async () => {
    await startSyncing();

    expect(channel().availability.get(`fake-dbl|${TODAY}`)).toBe(2);
    expect(channel().availability.get(`fake-ste|${TODAY}`)).toBe(1);
    expect(channel().availability.get(`fake-dbl|${night(200)}`)).toBe(0); // no inventory there
    expect(channel().availability.size).toBe(2 * 365);
    expect(rate('fake-dbl-bar', 0)).toMatchObject({ prices: [{ occupancy: 1, amountMinor: 11_500_00n }, { occupancy: 2, amountMinor: 11_500_00n }], stopSell: false });
    expect(rate('fake-dbl-nrf', 0)).toMatchObject({ prices: [{ occupancy: 2, amountMinor: 9_000_00n }], stopSell: false });
    expect(rate('fake-ste-bar', 0)).toMatchObject({ prices: [{ occupancy: 2, amountMinor: 20_000_00n }, { occupancy: 3, amountMinor: 22_000_00n }] });
    expect(rate('fake-dbl-bar', NIGHTS)).toMatchObject({ prices: [], stopSell: true });
    expect(channel().restrictions.has(`fake-twn-bar|${TODAY}`)).toBe(false);

    // One batch, two calls (availability, restrictions), nights merged into ranges
    const [log] = await logs();

    expect(log).toMatchObject({ dirtyRows: 365 * 5, rejected: 0, error: null });
    expect(log!.items).toBeLessThan(20);
    expect(channel().calls.map(c => c.endpoint)).toEqual(['availability', 'restrictions']);
    expect(await dirty()).toBe(0);
  });

  it('a booking lowers the pushed availability; a cancellation gives it back', async () => {
    await startSyncing();
    const booked = await book();
    await drain();

    expect([0, 1, 2].map(n => channel().availability.get(`fake-dbl|${night(n)}`))).toEqual([1, 1, 2]);
    expect((await logs()).at(-1)).toMatchObject({ dirtyRows: 2, items: 1 });

    await call(cancelReservation, { id: booked.id, version: 1, reason: 'Plans changed', waiveFee: true });
    await drain();

    expect(channel().availability.get(`fake-dbl|${TODAY}`)).toBe(2);
  });

  it('coalesces 50 edits to one night into one pushed item per rate, with the last value', async () => {
    await startSyncing();
    const before = (await logs()).length;
    for (let i = 1; i <= 50; i++) {
      await price(3, String(10_000 + i));
    }
    await drain();
    const after = await logs();

    expect(after).toHaveLength(before + 1);
    expect(after.at(-1)).toMatchObject({ dirtyRows: 2, items: 2 });
    expect(rate('fake-dbl-bar', 3)!.prices[0]!.amountMinor).toBe(11_557_50n); // 10,050.00 + 15 %
  });

  it('stop sell closes the rate; a paused connection pushes every rate closed and keeps availability', async () => {
    await startSyncing();
    await call(setRestrictions, { ratePlanId: ids.bar, roomTypeId: ids.dlx, from: night(4), to: night(4), weekdays: [0, 1, 2, 3, 4, 5, 6], minLos: 2, maxLos: null, cta: true, ctd: false, stopSell: true });
    await drain();

    expect(rate('fake-dbl-bar', 4)).toMatchObject({ stopSell: true, cta: true, minLos: 2 });
    expect(rate('fake-dbl-nrf', 4)).toMatchObject({ stopSell: false });

    await call(setChannelStatus, { connectionId: ids.connection, status: 'paused' });
    await drain();

    expect(rate('fake-dbl-bar', 0)).toMatchObject({ prices: [], stopSell: true });
    expect(rate('fake-ste-bar', 5)).toMatchObject({ prices: [], stopSell: true });
    expect(channel().availability.get(`fake-dbl|${TODAY}`)).toBe(2);

    // While paused, changes aren't tracked; starting again sends everything
    await price(1, '12000');

    expect(await dirty()).toBe(0);

    await call(setChannelStatus, { connectionId: ids.connection, status: 'active' });
    await drain();

    expect(rate('fake-dbl-bar', 1)).toMatchObject({ prices: [{ occupancy: 1, amountMinor: 13_800_00n }, { occupancy: 2, amountMinor: 13_800_00n }], stopSell: false });
  });

  it('a night changed again during a push stays dirty and goes in the next push', async () => {
    await startSyncing();
    await tenantTransaction(db(), scope(), tx => captureChange(tx, scope(), { ratePlanId: ids.bar, roomTypeId: ids.dlx, from: night(2), to: night(2) }));
    // While the push computes, another change to the same night commits
    h.duringPush = async (tx) => {
      h.duringPush = undefined;
      await tx.update(channelAriDirty).set({ dirtySince: sql`clock_timestamp() + interval '1 second'` }).where(eq(channelAriDirty.stayDate, night(2)));
    };
    await tenantTransaction(db(), scope(), tx => pushConnection(tx, scope(), ids.connection));

    expect(await dirty()).toBe(2);

    await tenantTransaction(db(), scope(), tx => pushConnection(tx, scope(), ids.connection));

    expect(await dirty()).toBe(0);
  });

  it('the minute sweep queues a push for a change left waiting, and nothing for a fresh one', async () => {
    await startSyncing();
    await tenantTransaction(db(), scope(), tx => captureChange(tx, scope(), { roomTypeId: ids.dlx, from: night(1), to: night(1), availabilityOnly: true }));
    await systemTransaction(db(), tx => tx.delete(outbox).where(eq(outbox.topic, 'channel.push')));
    const sweep = () => systemTransaction(db(), tx => HANDLERS['channel.sweep']({ tx, orgId: null, payload: {}, jobId: crypto.randomUUID(), attempt: 1 }));

    expect(await sweep()).toEqual({ connections: 0 });

    await systemTransaction(db(), tx => tx.update(channelAriDirty).set({ dirtySince: sql`now() - interval '1 minute'` }));

    expect(await sweep()).toEqual({ connections: 1 });

    await drain();

    expect(await dirty()).toBe(0);
  });

  it('a resync repairs a channel that lost everything', async () => {
    await startSyncing();
    wipeFakeChannel('fake-demo');

    expect(channel().availability.size).toBe(0);

    await call(resyncChannel, { connectionId: ids.connection });
    await drain();

    expect(channel().availability.size).toBe(2 * 365);
    expect(channel().restrictions.size).toBe(3 * 365);
    expect(rate('fake-dbl-bar', 0)!.prices[0]!.amountMinor).toBe(11_500_00n);
  });

  it('refused items and refused credentials show on the connection; an outage retries with the rows kept', async () => {
    await startSyncing();
    const setPartner = (partnerPropertyId: string) => systemTransaction(db(), tx => tx.update(channelConnection).set({ partnerPropertyId }).where(eq(channelConnection.id, ids.connection)));
    const connection = async () => (await db().select().from(channelConnection).where(eq(channelConnection.id, ids.connection)))[0]!;

    await setPartner('fake-rejects');
    await price(1, '11000');
    await drain();

    expect(await connection()).toMatchObject({ status: 'error', lastError: 'rejected' });
    expect((await logs()).at(-1)).toMatchObject({ rejected: 2, rejections: [expect.objectContaining({ code: 'fake-dbl-bar', date: night(1) }), expect.anything()] });

    // A clean push puts it back
    await setPartner('fake-demo');
    await price(1, '11500');
    await drain();

    expect(await connection()).toMatchObject({ status: 'active', lastError: null });

    await setPartner('fake-unauthorized');
    await price(1, '12000');
    await drain();

    expect(await connection()).toMatchObject({ status: 'error', lastError: 'unauthorized' });
    expect((await logs()).at(-1)).toMatchObject({ error: 'unauthorized', items: 0 });
    expect(await dirty()).toBe(2);

    await setPartner('fake-unavailable');
    const logged = (await logs()).length;

    await expect(tenantTransaction(db(), scope(), tx => pushConnection(tx, scope(), ids.connection))).rejects.toMatchObject({ reason: 'unavailable' });
    expect(await logs()).toHaveLength(logged);
    expect(await dirty()).toBe(2);
  });

  it('stays within the channel rate limit: a push is at most one call per kind, and the 11th in a minute waits', async () => {
    await startSyncing();
    wipeFakeChannel('fake-demo');
    for (let i = 0; i < 10; i++) {
      await tenantTransaction(db(), scope(), tx => captureChange(tx, scope(), { ratePlanId: ids.bar, roomTypeId: ids.dlx, from: night(1), to: night(1) }));
      await tenantTransaction(db(), scope(), tx => pushConnection(tx, scope(), ids.connection));
    }

    expect(channel().calls).toHaveLength(10);

    await tenantTransaction(db(), scope(), tx => captureChange(tx, scope(), { ratePlanId: ids.bar, roomTypeId: ids.dlx, from: night(1), to: night(1) }));

    await expect(tenantTransaction(db(), scope(), tx => pushConnection(tx, scope(), ids.connection))).rejects.toMatchObject({ reason: 'rate_limited' });
    expect(await dirty()).toBe(2);
  });

  describe('change capture: each service emits ari.changed in its own transaction', () => {
    const events = () => db().select({ payload: outbox.payload }).from(outbox).where(eq(outbox.topic, 'ari.changed')).orderBy(asc(outbox.createdAt));

    it('prices, restrictions, plans, blocks and bookings announce what they changed; a refused change announces nothing', async () => {
      await price(1, '11000', [ids.dlx, ids.ste], 3);
      await call(setRestrictions, { ratePlanId: null, roomTypeId: ids.ste, from: night(2), to: night(2), weekdays: [0, 1, 2, 3, 4, 5, 6], minLos: null, maxLos: null, cta: false, ctd: false, stopSell: true });
      await call(setRatePlanActive, { id: ids.nrf, active: false });
      await call(createRoomBlock, { roomId: ids.room101, type: 'out_of_order', from: night(1), to: night(3), reason: 'Plumbing' });
      await book();

      expect((await events()).map(e => e.payload)).toEqual([
        { propertyId: ids.property, ratePlanId: ids.bar, from: night(1), to: night(3) },
        { propertyId: ids.property, roomTypeId: ids.ste, from: night(2), to: night(2) },
        { propertyId: ids.property, ratePlanId: ids.nrf, from: TODAY, to: expect.any(String) },
        { propertyId: ids.property, roomTypeId: ids.dlx, from: night(1), to: night(2), availabilityOnly: true },
        { propertyId: ids.property, roomTypeId: ids.dlx, from: TODAY, to: night(1), availabilityOnly: true },
      ]);

      // A booking that can't be sold rolls back with its event
      const before = (await events()).length;
      await systemTransaction(db(), tx => tx.update(roomTypeInventory).set({ sold: 1 }).where(eq(roomTypeInventory.roomTypeId, ids.dlx)));

      await expect(book()).rejects.toThrow('NO_AVAILABILITY');
      expect(await events()).toHaveLength(before);
    });

    it('without a syncing connection a change marks nothing and queues no push', async () => {
      await price(1, '11000');
      await drain();

      expect(await dirty()).toBe(0);
      expect((await db().select().from(outbox).where(eq(outbox.topic, 'channel.push')))).toEqual([]);
    });
  });
});
