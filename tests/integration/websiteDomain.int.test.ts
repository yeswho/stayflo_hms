import type { TestDb } from '@tests/support/db';
import type { HostingProvider } from '@/features/website/hosting/types';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addWebsiteDomain, checkWebsiteDomain, removeWebsiteDomain } from '@/features/website/actions';
import { HostingError } from '@/features/website/hosting/types';
import { getPublicSite, getWebsiteEditor } from '@/features/website/queries';
import { releaseDomain, runDomainCheck } from '@/features/website/service/domains';
import { auditLog, organization, orgMember, outbox, property, propertyMember, website, websiteDomain } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';

// A hotel's own domain (Unit 10.4, FR-22.4, ADR-033): staff add it, the worker's checks move it from pending to
// active (or failed) by ownership first and then the hosting provider, only an active domain of a published
// site serves it, and removing it hands the name back. The installation runs the fake hosting
// (DOMAIN_HOSTING=fake and SITE_DOMAIN=localhost:3000 in .env), so `.test` names are allowed.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_fewa';
const OTHER = 'org_other';
const NAME = 'www.fewahotel.test';

const db = () => h.testDb!.db;

/** A hosting provider the test steers: whether the name is served yet, and what add should throw. */
function steeredHosting() {
  const state = { ready: false, addError: null as HostingError | null, stateError: null as HostingError | null };
  const calls = { add: [] as string[], remove: [] as string[] };
  const hosting: HostingProvider = {
    name: 'fake',
    async addDomain(hostname) {
      calls.add.push(hostname);
      if (state.addError) {
        throw state.addError;
      }
    },
    async domainState(hostname) {
      if (state.stateError) {
        throw state.stateError;
      }
      return state.ready ? { ready: true, records: [] } : { ready: false, records: [{ type: 'CNAME', name: hostname, value: 'abc.vercel-dns-017.com' }] };
    },
    async removeDomain(hostname) {
      calls.remove.push(hostname);
    },
  };
  return { state, calls, hosting };
}

describe('Hotels\' own domains (Unit 10.4)', () => {
  const ids = { fewa: '', other: '' };

  const as = (userId: string, orgId = ORG) => {
    h.session = { userId, orgId, orgRole: 'org:admin' };
  };
  const call = async (fn: unknown, input: object, slug = 'pokhara', propertyId = ids.fewa) =>
    (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: slug, propertyId, input });
  const must = async (fn: unknown, input: object, slug?: string, propertyId?: string) => {
    const result = await call(fn, input, slug, propertyId);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    return result.data;
  };
  const fewa = { orgId: ORG, propertyId: '' };
  const row = async (orgId = ORG) => {
    const [found] = await systemTransaction(db(), tx => tx.select().from(websiteDomain).where(eq(websiteDomain.orgId, orgId)));
    return found!;
  };
  const checks = () => systemTransaction(db(), tx => tx.select().from(outbox).where(eq(outbox.topic, 'website_domain.check')).orderBy(outbox.createdAt));
  const check = (deps: Parameters<typeof runDomainCheck>[3], seq?: number, orgId = ORG, propertyId = ids.fewa) =>
    tenantTransaction(db(), { orgId }, async (tx) => {
      const [current] = await tx.select().from(websiteDomain).where(eq(websiteDomain.propertyId, propertyId));
      return runDomainCheck(tx, { orgId, propertyId }, { domainId: current!.id, seq: seq ?? current!.checkSeq }, deps);
    });
  const yes = async () => true;
  const no = async () => false;

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Fewa Hotels', clerkUpdatedAt: 0 }, { id: OTHER, name: 'Other', clerkUpdatedAt: 0 }]);
      await tx.insert(orgMember).values([
        { orgId: ORG, userId: 'user_owner', clerkRole: 'org:admin', clerkMembershipId: 'm1', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
        { orgId: OTHER, userId: 'user_other', clerkRole: 'org:admin', clerkMembershipId: 'm2', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
      ]);
      const [mine] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Fewa Lakeside', currentBusinessDate: '2026-12-28' }).returning({ id: property.id });
      const [theirs] = await tx.insert(property).values({ orgId: OTHER, slug: 'pokhara', name: 'Other Hotel', currentBusinessDate: '2026-12-28' }).returning({ id: property.id });
      ids.fewa = mine!.id;
      ids.other = theirs!.id;
      fewa.propertyId = ids.fewa;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.fewa, userId: 'user_owner', role: 'general_manager', grantedBy: 'user_owner' });
      const published = { content: { version: 1 }, published: true, publishedTemplate: 'classic' as const, publishedContent: { version: 1 }, publishedAt: new Date(), updatedBy: 'seed' };
      await tx.insert(website).values([
        { orgId: ORG, propertyId: ids.fewa, slug: 'fewa', ...published },
        { orgId: OTHER, propertyId: ids.other, slug: 'other', ...published },
      ]);
    });
    as('user_owner');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('adds the domain as pending, audited, with its first check queued', async () => {
    const view = await must(addWebsiteDomain, { hostname: ' https://WWW.FewaHotel.test/ ' });

    expect(view).toMatchObject({
      hostname: NAME,
      status: 'pending',
      ownership: { type: 'TXT', name: `_stayflo.${NAME}` },
      routing: [{ type: 'CNAME', name: NAME, value: 'cname.vercel-dns.com' }],
      ownershipOk: null,
      lastCheckedAt: null,
    });
    expect(view.ownership.value).toMatch(/^stayflo-verify=[0-9a-f]{32}$/);

    const stored = await row();

    expect(stored.checkDeadline.getTime() - stored.createdAt.getTime()).toBe(72 * 3_600_000);
    expect((await checks()).map(job => job.payload)).toEqual([{ propertyId: ids.fewa, domainId: stored.id, seq: 1 }]);

    const [audit] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'website.domain.add')));

    expect(audit).toMatchObject({ actorUserId: 'user_owner', entityId: stored.id, after: { hostname: NAME, status: 'pending' } });
    expect((await getWebsiteEditor({ ...fewa, scope: 'property', currency: 'NPR' } as never)).domain).toMatchObject({ hostname: NAME, status: 'pending' });
  });

  it('refuses a name that isn\'t a domain, StayFlo\'s own names, and a second domain', async () => {
    for (const hostname of ['not a domain', 'fewa.localhost', 'localhost', '203.0.113.7']) {
      const result = await call(addWebsiteDomain, { hostname });

      expect(result.ok).toBe(false);
      expect(result.error).toMatchObject({ code: 'VALIDATION_ERROR', fieldErrors: { hostname: ['invalid'] } });
    }
    await must(addWebsiteDomain, { hostname: NAME });

    expect((await call(addWebsiteDomain, { hostname: 'book.fewahotel.test' })).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { hostname: ['exists'] } });
  });

  it('waits for the ownership record, checking again later, and asks nothing of the provider until it\'s there', async () => {
    const { calls, hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });

    expect(await check({ hosting, ownership: no })).toEqual({ outcome: 'waiting', reason: 'ownership_not_found' });

    expect(await row()).toMatchObject({ status: 'pending', checks: 1, ownershipOk: false, routingOk: null, providerAdded: false });
    expect(calls.add).toEqual([]);

    const queued = await checks();

    expect(queued).toHaveLength(2);
    expect(queued[1]!.availableAt.getTime() - queued[1]!.createdAt.getTime()).toBeGreaterThanOrEqual(59_000);
  });

  it('adds the name to the provider once owned, waits for DNS, then goes live, audited as the system', async () => {
    const { state, calls, hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });

    expect(await check({ hosting, ownership: yes })).toEqual({ outcome: 'waiting', reason: 'dns_not_pointing' });
    expect(await row()).toMatchObject({ status: 'pending', ownershipOk: true, routingOk: false, providerAdded: true, providerRecords: [{ type: 'CNAME', name: NAME, value: 'abc.vercel-dns-017.com' }] });
    // The editor shows what the provider asked for
    expect((await getWebsiteEditor({ ...fewa, scope: 'property', currency: 'NPR' } as never)).domain!.routing).toEqual([{ type: 'CNAME', name: NAME, value: 'abc.vercel-dns-017.com' }]);

    state.ready = true;

    expect(await check({ hosting, ownership: yes })).toEqual({ outcome: 'active' });

    // Added once, not again on the next check
    expect(calls.add).toEqual([NAME]);
    expect(await row()).toMatchObject({ status: 'active', failureReason: null, routingOk: true, providerRecords: null, checks: 2 });
    expect((await row()).verifiedAt).not.toBeNull();

    const [audit] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'website.domain.activate')));

    expect(audit).toMatchObject({ actorType: 'system', after: { status: 'active', hostname: NAME } });
    // Live: no further check is queued
    expect(await checks()).toHaveLength(2);
  });

  it('fails once the window closes, with the step that was missing', async () => {
    const { hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });
    const late = new Date(Date.now() + 73 * 3_600_000);

    expect(await check({ hosting, ownership: no, now: late })).toEqual({ outcome: 'failed', reason: 'ownership_not_found' });
    expect(await row()).toMatchObject({ status: 'failed', failureReason: 'ownership_not_found' });

    const [audit] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'website.domain.fail')));

    expect(audit).toMatchObject({ actorType: 'system', after: { status: 'failed', failureReason: 'ownership_not_found' } });
  });

  it('fails a name the provider says is taken or refuses, and retries one it can\'t reach', async () => {
    const { state, hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });

    state.addError = new HostingError('unavailable', 'down');

    await expect(check({ hosting, ownership: yes })).rejects.toThrow('down');
    // Rolled back: the job retries from the same state
    expect(await row()).toMatchObject({ status: 'pending', checks: 0, providerAdded: false });

    state.addError = new HostingError('taken', 'on another project');

    expect(await check({ hosting, ownership: yes })).toEqual({ outcome: 'failed', reason: 'taken' });
  });

  it('starts a new chain on "check now", so the old chain\'s next job stops', async () => {
    const { hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });
    await check({ hosting, ownership: no, now: new Date(Date.now() + 73 * 3_600_000) });

    expect((await row()).status).toBe('failed');

    const view = await must(checkWebsiteDomain, {});

    expect(view).toMatchObject({ status: 'pending', failureReason: null });
    expect(await row()).toMatchObject({ checkSeq: 2, checks: 0 });
    expect(await check({ hosting, ownership: yes }, 1)).toEqual({ outcome: 'stale' });
    expect((await checks()).at(-1)!.payload).toMatchObject({ seq: 2 });

    // A connected domain needs no check
    await check({ hosting: { ...hosting, domainState: async () => ({ ready: true, records: [] }) }, ownership: yes });

    expect((await call(checkWebsiteDomain, {})).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { hostname: ['active'] } });
  });

  it('serves the site on an active domain only, and tells the subdomain where it moved', async () => {
    const { state, hosting } = steeredHosting();
    await must(addWebsiteDomain, { hostname: NAME });

    // Pending: the domain serves nothing, the subdomain still serves the site
    expect(await getPublicSite(NAME, 'en')).toBeNull();
    expect(await getPublicSite('fewa', 'en')).toMatchObject({ slug: 'fewa', domain: null });

    state.ready = true;
    await check({ hosting, ownership: yes });

    expect(await getPublicSite(NAME, 'en')).toMatchObject({ slug: 'fewa', domain: NAME, property: { name: 'Fewa Lakeside' } });
    expect(await getPublicSite('fewa', 'en')).toMatchObject({ domain: NAME });
    // Not a key form the proxy writes, nor another hotel's name
    expect(await getPublicSite('WWW.FEWAHOTEL.TEST', 'en')).toBeNull();
    expect(await getPublicSite('other.fewahotel.test', 'en')).toBeNull();

    // Unpublished: the domain stays connected and serves nothing
    await systemTransaction(db(), tx => tx.update(website).set({ published: false }).where(eq(website.propertyId, ids.fewa)));

    expect(await getPublicSite(NAME, 'en')).toBeNull();
  });

  it('lets only one claim on a name go live, without showing the other tenant\'s row', async () => {
    const { state, hosting } = steeredHosting();
    state.ready = true;
    await must(addWebsiteDomain, { hostname: NAME });
    // The other group claims the same name while ours is pending: allowed (we haven't proved anything yet)
    as('user_other', OTHER);
    await must(addWebsiteDomain, { hostname: NAME }, 'pokhara', ids.other);

    expect(await check({ hosting, ownership: yes }, undefined, OTHER, ids.other)).toEqual({ outcome: 'active' });

    as('user_owner');

    expect(await check({ hosting, ownership: yes })).toEqual({ outcome: 'failed', reason: 'taken' });

    // Now active elsewhere, a new claim is refused at once
    await must(removeWebsiteDomain, {});

    expect((await call(addWebsiteDomain, { hostname: NAME })).error).toMatchObject({ code: 'CONFLICT', fieldErrors: { hostname: ['taken'] } });
    // RLS: our editor never sees their row
    expect(await tenantTransaction(db(), fewa, tx => tx.select().from(websiteDomain))).toEqual([]);
  });

  it('removes the domain at once and releases the name, unless another claim added it', async () => {
    const { state, calls, hosting } = steeredHosting();
    state.ready = true;
    await must(addWebsiteDomain, { hostname: NAME });
    await check({ hosting, ownership: yes });

    expect(await must(removeWebsiteDomain, {})).toEqual({ removed: NAME });

    expect(await getPublicSite(NAME, 'en')).toBeNull();
    expect(await getPublicSite('fewa', 'en')).toMatchObject({ domain: null });

    const [release] = await systemTransaction(db(), tx => tx.select().from(outbox).where(eq(outbox.topic, 'website_domain.release')));

    expect(release!.payload).toEqual({ propertyId: ids.fewa, hostname: NAME });

    const [audit] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(and(eq(auditLog.action, 'website.domain.remove'), eq(auditLog.orgId, ORG))));

    expect(audit).toMatchObject({ before: { hostname: NAME, status: 'active' } });
    expect((await call(removeWebsiteDomain, {})).error).toMatchObject({ code: 'NOT_FOUND' });

    expect(await tenantTransaction(db(), fewa, tx => releaseDomain(tx, NAME, hosting))).toEqual({ outcome: 'released' });
    expect(calls.remove).toEqual([NAME]);

    // Another group's claim added the name: removing ours leaves it on the project
    await systemTransaction(db(), tx => tx.insert(websiteDomain).values({ orgId: OTHER, propertyId: ids.other, hostname: NAME, token: 't', providerAdded: true, checkDeadline: new Date(), createdBy: 'seed' }));

    expect(await tenantTransaction(db(), fewa, tx => releaseDomain(tx, NAME, hosting))).toEqual({ outcome: 'kept' });
    expect(calls.remove).toEqual([NAME]);
  });

  it('keeps one active site per name and one domain per property in the database', async () => {
    const base = { hostname: NAME, token: 't', checkDeadline: new Date(), createdBy: 'seed' };
    await systemTransaction(db(), tx => tx.insert(websiteDomain).values({ orgId: ORG, propertyId: ids.fewa, ...base, status: 'active', verifiedAt: new Date() }));

    await expect(systemTransaction(db(), tx => tx.insert(websiteDomain).values({ orgId: OTHER, propertyId: ids.other, ...base, status: 'active', verifiedAt: new Date() }))).rejects.toThrow();
    await expect(systemTransaction(db(), tx => tx.insert(websiteDomain).values({ orgId: ORG, propertyId: ids.fewa, ...base, hostname: 'book.fewahotel.test' }))).rejects.toThrow();
    await expect(systemTransaction(db(), tx => tx.insert(websiteDomain).values({ orgId: OTHER, propertyId: ids.other, ...base, status: 'failed' }))).rejects.toThrow();
  });
});
