import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { updateRatePlan } from '@/features/rates/actions';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { publishWebsite, saveWebsite, setWebsiteAddress, unpublishWebsite } from '@/features/website/actions';
import { getPublicSite, getPublicSitePhoto, getWebsiteEditor, searchSiteAvailability } from '@/features/website/queries';
import { auditLog, organization, orgMember, property, propertyMember, ratePlan, ratePrice, roomType, roomTypeInventory, website, websiteMedia } from '@/models/Schema';
import { anonymousTransaction, systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';

// The public hotel website (Unit 10.2, FR-22.2, ADR-031): a published site is found by its address through one
// SECURITY DEFINER door, shows only its own property's public data and photographs, and prices stays exactly
// as the staff search does, on the plans sold online.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  objects: new Map<string, Uint8Array>(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withAnonymous: <T>(fn: (tx: DbExecutor) => Promise<T>) => anonymousTransaction(h.testDb!.db, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
vi.mock('@/server/storage', async (original) => {
  const actual = await original<typeof import('@/server/storage')>();
  return {
    ...actual,
    storageConfigured: async () => true,
    getObjectBytes: async (_scope: unknown, _kind: unknown, key: string) => {
      const bytes = h.objects.get(key);
      if (!bytes) {
        throw new Error('NoSuchKey');
      }
      return bytes;
    },
  };
});

const ORG = 'org_fewa';
const OTHER = 'org_other';
const TODAY = '2026-12-28';

const db = () => h.testDb!.db;

describe('Public hotel website (Unit 10.2)', () => {
  const ids = { fewa: '', annex: '', other: '', dlx: '', twn: '', annexType: '', bar: '', nref: '', web: '', hero: '', spare: '' };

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
  const ctx = (propertyId = ids.fewa) => ({ scope: 'property', orgId: ORG, propertyId, propertySlug: 'pokhara', userId: 'user_owner', orgRole: 'org:admin', grants: [], role: null, impersonatorUserId: null, requestId: 'r', propertyName: 'Fewa Lakeside', timezone: 'Asia/Kathmandu', currency: 'NPR', businessDate: TODAY, fiscalCalendar: 'nepal', country: 'NP' }) as never;

  /** Publishes the pokhara site at `fewa` with a hero photo and one room. */
  const publishFewa = async () => {
    await must(setWebsiteAddress, { slug: 'fewa' });
    await must(saveWebsite, { section: 'hero', value: { headline: { en: 'Rooms on the lake', ne: '' }, tagline: { en: '', ne: '' }, image: { mediaId: ids.hero, alt: { en: 'The lake', ne: '' } } } });
    await must(publishWebsite, { draftSavedAt: null });
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.objects.clear();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Fewa Hotels', clerkUpdatedAt: 0 }, { id: OTHER, name: 'Other', clerkUpdatedAt: 0 }]);
      await tx.insert(orgMember).values([
        { orgId: ORG, userId: 'user_owner', clerkRole: 'org:admin', clerkMembershipId: 'm1', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
        { orgId: OTHER, userId: 'user_other', clerkRole: 'org:admin', clerkMembershipId: 'm2', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
      ]);
      const [fewa, annex] = await tx.insert(property).values([
        { orgId: ORG, slug: 'pokhara', name: 'Fewa Lakeside', currentBusinessDate: TODAY, address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski' } },
        { orgId: ORG, slug: 'annex', name: 'Fewa Annex', currentBusinessDate: TODAY },
      ]).returning({ id: property.id });
      ids.fewa = fewa!.id;
      ids.annex = annex!.id;
      const [other] = await tx.insert(property).values({ orgId: OTHER, slug: 'pokhara', name: 'Other Hotel', currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.other = other!.id;
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ids.fewa, userId: 'user_owner', role: 'general_manager', grantedBy: 'user_owner' });

      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.fewa, code: 'DLX', name: 'Deluxe lake view', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1, sort: 1 },
        { orgId: ORG, propertyId: ids.fewa, code: 'TWN', name: 'Garden twin', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, sort: 2 },
        { orgId: ORG, propertyId: ids.annex, code: 'ANX', name: 'Annex room', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(t => t.code === 'DLX')!.id;
      ids.twn = types.find(t => t.code === 'TWN')!.id;
      ids.annexType = types.find(t => t.code === 'ANX')!.id;

      // BAR and WEB (derived, -10 %) are sold online; NREF isn't
      const [bar] = await tx.insert(ratePlan).values({ orgId: ORG, propertyId: ids.fewa, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' }, bookableOnline: false, sort: 0 }).returning({ id: ratePlan.id });
      ids.bar = bar!.id;
      const plans = await tx.insert(ratePlan).values([
        { orgId: ORG, propertyId: ids.fewa, code: 'WEB', name: 'Web rate', parentId: ids.bar, derivation: 'percent', derivationValue: -1000n, cancellationPolicy: { type: 'non_refundable' }, bookableOnline: true, mealPlan: 'CP', sort: 1 },
        { orgId: ORG, propertyId: ids.fewa, code: 'NREF', name: 'Non-refundable', parentId: ids.bar, derivation: 'percent', derivationValue: -1500n, cancellationPolicy: { type: 'non_refundable' }, bookableOnline: false, sort: 2 },
      ]).returning({ id: ratePlan.id, code: ratePlan.code });
      ids.web = plans.find(p => p.code === 'WEB')!.id;
      ids.nref = plans.find(p => p.code === 'NREF')!.id;
      const nights = Array.from({ length: 10 }, (_, i) => addDays(TODAY, i));
      await tx.insert(roomTypeInventory).values(nights.flatMap(stayDate => [
        { orgId: ORG, propertyId: ids.fewa, roomTypeId: ids.dlx, stayDate, physical: 4 },
        { orgId: ORG, propertyId: ids.fewa, roomTypeId: ids.twn, stayDate, physical: 2, sold: 2 },
      ]));
      await tx.insert(ratePrice).values(nights.flatMap(stayDate => [
        { orgId: ORG, propertyId: ids.fewa, ratePlanId: ids.bar, roomTypeId: ids.dlx, stayDate, amountMinor: 8_000_00n, extraAdultMinor: 1_500_00n },
        { orgId: ORG, propertyId: ids.fewa, ratePlanId: ids.bar, roomTypeId: ids.twn, stayDate, amountMinor: 6_000_00n },
      ]));

      const [hero, spare] = await tx.insert(websiteMedia).values([
        { orgId: ORG, propertyId: ids.fewa, largeKey: 'k/hero-l.webp', smallKey: 'k/hero-s.webp', width: 2400, height: 1600, smallWidth: 1200, smallHeight: 800, bytes: 10, createdBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.fewa, largeKey: 'k/spare-l.webp', smallKey: 'k/spare-s.webp', width: 2400, height: 1600, smallWidth: 1200, smallHeight: 800, bytes: 10, createdBy: 'user_owner' },
      ]).returning({ id: websiteMedia.id });
      ids.hero = hero!.id;
      ids.spare = spare!.id;
    });
    h.objects.set('k/hero-l.webp', new Uint8Array([1]));
    h.objects.set('k/spare-l.webp', new Uint8Array([2]));
    as('user_owner');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('needs an address to publish, unique across every group, never a reserved word, audited', async () => {
    expect(await call(publishWebsite, { draftSavedAt: null })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { slug: ['required'] } } });
    expect(await call(setWebsiteAddress, { slug: 'www' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await call(setWebsiteAddress, { slug: 'Fe' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    expect(await must(setWebsiteAddress, { slug: '  Fewa ' })).toEqual({ slug: 'fewa' });
    expect((await getWebsiteEditor(ctx())).slug).toBe('fewa');

    // Another group's property can't take it, although its property slug is the same
    as('user_other', OTHER);

    expect(await call(setWebsiteAddress, { slug: 'fewa' }, 'pokhara', ids.other)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { slug: ['taken'] } } });
    expect(await must(setWebsiteAddress, { slug: 'other-hotel' }, 'pokhara', ids.other)).toEqual({ slug: 'other-hotel' });

    const audits = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'website.set_address')));

    expect(audits.map(a => [a.orgId, a.before, a.after])).toEqual(expect.arrayContaining([
      [ORG, { slug: null }, { slug: 'fewa' }],
      [OTHER, { slug: null }, { slug: 'other-hotel' }],
    ]));
  });

  it('finds a site by its address only while it is published, at an active property of a live group', async () => {
    expect(await getPublicSite('fewa', 'en')).toBeNull();

    await publishFewa();
    const site = await getPublicSite('fewa', 'en');

    expect(site).toMatchObject({
      slug: 'fewa',
      template: 'classic',
      property: { name: 'Fewa Lakeside' },
      quoteScope: { orgId: ORG, propertyId: ids.fewa, currency: 'NPR', businessDate: TODAY },
    });
    expect(site!.content.hero.headline.en).toBe('Rooms on the lake');
    expect(await getPublicSite('nobody', 'en')).toBeNull();
    expect(await getPublicSite('../fewa', 'en')).toBeNull();

    await must(unpublishWebsite, {});

    expect(await getPublicSite('fewa', 'en')).toBeNull();

    await must(publishWebsite, { draftSavedAt: null });
    await systemTransaction(db(), tx => tx.update(property).set({ isActive: false }).where(eq(property.id, ids.fewa)));

    expect(await getPublicSite('fewa', 'en')).toBeNull();

    await systemTransaction(db(), async (tx) => {
      await tx.update(property).set({ isActive: true }).where(eq(property.id, ids.fewa));
      await tx.update(organization).set({ status: 'deleted' }).where(eq(organization.id, ORG));
    });

    expect(await getPublicSite('fewa', 'en')).toBeNull();
  });

  it('opens no tenant data to the anonymous role but the resolver\'s org and property', async () => {
    await publishFewa();

    const seen = await anonymousTransaction(db(), async tx => ({
      websites: await tx.select().from(website),
      media: await tx.select().from(websiteMedia),
      plans: await tx.select().from(ratePlan),
      properties: await tx.select().from(property),
      resolved: (await tx.execute(sql`select * from stayflo_resolve_site('fewa')`) as unknown as { rows: object[] }).rows,
    }));

    expect(seen).toEqual({ websites: [], media: [], plans: [], properties: [], resolved: [{ org_id: ORG, property_id: ids.fewa, slug: 'fewa', domain: null }] });
  });

  it('shows only its own property\'s rooms, never a sibling property\'s in the same group', async () => {
    await publishFewa();
    // The annex publishes its own site
    await systemTransaction(db(), tx => tx.insert(website).values({ orgId: ORG, propertyId: ids.annex, slug: 'fewa-annex', content: { version: 1 }, published: true, publishedTemplate: 'horizon', publishedContent: { version: 1 }, publishedAt: new Date(), updatedBy: 'user_owner' }));

    const fewa = await getPublicSite('fewa', 'en');
    const annex = await getPublicSite('fewa-annex', 'en');

    expect(fewa!.rooms.map(room => room.name)).toEqual(['Deluxe lake view', 'Garden twin']);
    expect(annex!.rooms.map(room => room.name)).toEqual(['Annex room']);
    expect(annex!.template).toBe('horizon');
  });

  it('serves only the photographs the published copy shows', async () => {
    await publishFewa();

    expect(await getPublicSitePhoto('fewa', ids.hero, 'large')).toEqual(new Uint8Array([1]));
    // In the library, not on the site
    expect(await getPublicSitePhoto('fewa', ids.spare, 'large')).toBeNull();

    // In the draft only, until the next publish
    await must(saveWebsite, { section: 'gallery', value: [{ mediaId: ids.spare, alt: { en: '', ne: '' } }] });

    expect(await getPublicSitePhoto('fewa', ids.spare, 'large')).toBeNull();

    await must(publishWebsite, { draftSavedAt: null });

    expect(await getPublicSitePhoto('fewa', ids.spare, 'large')).toEqual(new Uint8Array([2]));
    expect(await getPublicSitePhoto('nobody', ids.hero, 'large')).toBeNull();
  });

  it('prices a stay exactly as the staff search, on the plans sold online only', async () => {
    await publishFewa();
    const site = await getPublicSite('fewa', 'en');
    const search = { arrival: addDays(TODAY, 2), departure: addDays(TODAY, 5), adults: 3, children: 0 };

    const staff = await searchAvailability(ctx(), search);
    const web = await searchSiteAvailability(site!.quoteScope, search);

    expect(staff.ok && web.ok).toBe(true);

    if (!staff.ok || !web.ok) {
      return;
    }
    const plans = (result: typeof staff, type: string) => result.types.find(t => t.id === type)!.plans.map(plan => plan.code);

    expect(plans(staff, ids.dlx)).toEqual(['BAR', 'WEB', 'NREF']);
    // WEB is online though its parent BAR is not
    expect(plans(web, ids.dlx)).toEqual(['WEB']);

    const quote = (result: typeof staff) => result.types.find(t => t.id === ids.dlx)!.plans.find(plan => plan.code === 'WEB')!.quote;

    expect(quote(web)).toEqual(quote(staff));
    // 3 nights × (8,000 − 10 % + 1,500 for the third adult): the derivation applies to the room price only
    expect(quote(web)).toMatchObject({ ok: true, totalMinor: 3n * (7_200_00n + 1_500_00n) });

    // Sold out stays sold out
    expect(web.types.find(t => t.id === ids.twn)!.remaining).toBe(0);

    // Before the business date: refused, as for staff
    expect(await searchSiteAvailability(site!.quoteScope, { ...search, arrival: addDays(TODAY, -1) })).toEqual({ ok: false, reason: 'past', date: TODAY });
  });

  it('sells a plan online once the plan form says so, audited with the plan', async () => {
    await publishFewa();
    const site = await getPublicSite('fewa', 'en');
    const search = { arrival: addDays(TODAY, 1), departure: addDays(TODAY, 2), adults: 2, children: 0 };
    const codes = async () => {
      const result = await searchSiteAvailability(site!.quoteScope, search);
      return result.ok ? result.types.find(t => t.id === ids.dlx)!.plans.map(plan => plan.code) : [];
    };

    expect(await codes()).toEqual(['WEB']);

    await must(updateRatePlan, { id: ids.bar, code: 'BAR', name: 'Best available', mealPlan: 'EP', taxInclusive: false, bookableOnline: true, pricing: { kind: 'base' }, cancellationPolicy: { type: 'non_refundable' }, sort: 0 });

    expect(await codes()).toEqual(['BAR', 'WEB']);

    const [audit] = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'rate_plan.updated')));

    expect(audit).toMatchObject({ entityId: ids.bar, before: expect.objectContaining({ bookableOnline: false }), after: expect.objectContaining({ bookableOnline: true }) });
  });
});
