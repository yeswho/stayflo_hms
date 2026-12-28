import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addWebsitePhoto, publishWebsite, removeWebsitePhoto, requestWebsitePhotoUpload, saveWebsite, setWebsiteAddress, unpublishWebsite } from '@/features/website/actions';
import { CONTENT_VERSION } from '@/features/website/content';
import { getSiteContent, getWebsiteEditor } from '@/features/website/queries';
import { auditLog, organization, orgMember, property, propertyMember, roomType, website, websiteMedia } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';

// The hotel website's content model and editor (Unit 10.1, FR-22.1): sections saved to a draft, publishing a
// whole copy, and photos checked and resized on upload, all audited and scoped to one property.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  objects: new Map<string, Uint8Array>(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
// An in-memory bucket: keys and scope checks are the real ones
vi.mock('@/server/storage', async (original) => {
  const actual = await original<typeof import('@/server/storage')>();
  const types: Record<string, Record<string, string>> = actual.UPLOAD_KINDS as never;
  return {
    ...actual,
    storageConfigured: async () => true,
    newObjectKey: async (scope: { orgId: string; propertyId: string | null }, kind: keyof typeof actual.UPLOAD_KINDS, contentType: string) =>
      `${actual.keyPrefix(scope, kind)}${crypto.randomUUID()}.${types[kind]!.types![contentType as never]}`,
    presignUpload: async (_scope: unknown, _kind: unknown, key: string) => `https://bucket.example/${key}?signed`,
    getObjectBytes: async (_scope: unknown, _kind: unknown, key: string) => {
      const bytes = h.objects.get(key);
      if (!bytes) {
        throw new Error('NoSuchKey');
      }
      return bytes;
    },
    putObject: async (_scope: unknown, _kind: unknown, key: string, body: Uint8Array) => {
      h.objects.set(key, body);
    },
    deleteObject: async (_scope: unknown, _kind: unknown, key: string) => {
      h.objects.delete(key);
    },
  };
});

const ORG = 'org_fewa';
const OTHER = 'org_other';

const db = () => h.testDb!.db;

/** A test photograph: a plain colour JPEG of the given size, tagged as taken sideways and carrying EXIF. */
const jpeg = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#7a8f6a' } })
  .jpeg()
  .withMetadata({ orientation: 6 })
  .withExif({ IFD0: { Copyright: 'Camera owner', ImageDescription: 'Lakeside, 28.2096 N 83.9856 E' } })
  .toBuffer()
  .then(buffer => new Uint8Array(buffer));

describe('Hotel website content and editor (Unit 10.1)', () => {
  const ids = { property: '', dlx: '', twin: '', otherProperty: '', otherType: '' };
  const as = (userId: string, orgId = ORG) => {
    h.session = { userId, orgId, orgRole: userId === 'user_owner' ? 'org:admin' : 'org:member' };
  };
  const call = async (fn: unknown, input: object, slug = 'pokhara', propertyId = ids.property) =>
    (fn as (c: object) => Promise<{ ok: boolean; data?: any; error?: any }>)({ propertySlug: slug, propertyId, input });
  const must = async (fn: unknown, input: object) => {
    const result = await call(fn, input);
    if (!result.ok) {
      throw new Error(JSON.stringify(result.error));
    }
    return result.data;
  };
  const siteRow = async () => (await systemTransaction(db(), tx => tx.select().from(website).where(eq(website.propertyId, ids.property))))[0]!;
  const ctx = () => ({ scope: 'property', orgId: ORG, propertyId: ids.property, propertySlug: 'pokhara', userId: 'user_gm', orgRole: 'org:member', grants: [], role: 'general_manager', impersonatorUserId: null, requestId: 'r', propertyName: 'Fewa Lakeside', timezone: 'Asia/Kathmandu', currency: 'NPR', businessDate: '2026-12-28', fiscalCalendar: 'nepal', country: 'NP' }) as never;

  /** Uploads bytes the way the browser does (signed key, then PUT) and adds the photo. */
  const upload = async (bytes: Uint8Array, contentType = 'image/jpeg') => {
    const target = await requestWebsitePhotoUpload({ propertySlug: 'pokhara', propertyId: ids.property, input: { contentType, bytes: bytes.byteLength } });

    expect(target).not.toBeNull();

    h.objects.set(target!.key, bytes);
    return { key: target!.key, result: await call(addWebsitePhoto, { key: target!.key }) };
  };

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.objects.clear();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Fewa Hotels', clerkUpdatedAt: 0 }, { id: OTHER, name: 'Other', clerkUpdatedAt: 0 }]);
      await tx.insert(orgMember).values(['user_owner', 'user_gm', 'user_desk'].map(userId => ({ orgId: ORG, userId, clerkRole: userId === 'user_owner' ? 'org:admin' : 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [pokhara] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Fewa Lakeside', currentBusinessDate: '2026-12-28', address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski', postalCode: '33700' } }).returning({ id: property.id });
      ids.property = pokhara!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.property, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: ids.property, userId: 'user_desk', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
      const types = await tx.insert(roomType).values([
        { orgId: ORG, propertyId: ids.property, code: 'DLX', name: 'Deluxe lake view', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 2, maxChildren: 1, sort: 2 },
        { orgId: ORG, propertyId: ids.property, code: 'TWN', name: 'Garden twin', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, sort: 1 },
        { orgId: ORG, propertyId: ids.property, code: 'OLD', name: 'Old annex', baseOccupancy: 1, maxOccupancy: 1, maxAdults: 1, isActive: false },
      ]).returning({ id: roomType.id, code: roomType.code });
      ids.dlx = types.find(type => type.code === 'DLX')!.id;
      ids.twin = types.find(type => type.code === 'TWN')!.id;
      const [other] = await tx.insert(property).values({ orgId: OTHER, slug: 'elsewhere', name: 'Elsewhere', currentBusinessDate: '2026-12-28' }).returning({ id: property.id });
      ids.otherProperty = other!.id;
      const [otherType] = await tx.insert(roomType).values({ orgId: OTHER, propertyId: other!.id, code: 'STD', name: 'Standard', baseOccupancy: 1, maxOccupancy: 2, maxAdults: 2 }).returning({ id: roomType.id });
      ids.otherType = otherType!.id;
    });
    as('user_gm');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('starts from an empty draft that lists the live room types and the property\'s own details', async () => {
    const editor = await getWebsiteEditor(ctx());

    expect(editor).toMatchObject({ template: 'classic', savedAt: null, published: false, publishedContent: null, photos: [], storage: true });
    expect(editor.content.version).toBe(CONTENT_VERSION);

    const site = await getSiteContent(ctx(), 'draft', 'en');

    // No rooms chosen: every active type by its own order; the inactive one is left out
    expect(site!.rooms.map(room => room.name)).toEqual(['Garden twin', 'Deluxe lake view']);
    expect(site!.property).toEqual({ name: 'Fewa Lakeside', address: expect.objectContaining({ line1: 'Lakeside Road' }), checkinTime: '14:00', checkoutTime: '12:00' });
    expect(await getSiteContent(ctx(), 'published', 'en')).toBeNull();
  });

  it('saves one section at a time, trimmed, audited with that section before and after', async () => {
    const saved = await must(saveWebsite, { section: 'hero', value: { headline: { en: '  Rooms on the lake  ', ne: '' }, tagline: { en: 'Five minutes from the boats.', ne: 'डुङ्गाघाटबाट पाँच मिनेट।' }, image: null } });

    expect(saved.value.headline).toEqual({ en: 'Rooms on the lake', ne: '' });

    await must(saveWebsite, { section: 'template', value: 'courtyard' });
    await must(saveWebsite, { section: 'rooms', value: [{ roomTypeId: ids.dlx, description: { en: 'Balcony over the water.', ne: '' } }] });

    const row = await siteRow();

    expect(row.template).toBe('courtyard');
    expect(row.content).toMatchObject({ version: 1, hero: { headline: { en: 'Rooms on the lake' } }, rooms: [{ roomTypeId: ids.dlx, image: null }] });
    expect(row.published).toBe(false);

    const audits = await systemTransaction(db(), tx => tx.select().from(auditLog).where(and(eq(auditLog.orgId, ORG), eq(auditLog.action, 'website.save'))).orderBy(auditLog.at));

    expect(audits).toHaveLength(3);
    expect(audits[0]).toMatchObject({ entityType: 'website', actorUserId: 'user_gm', before: { hero: { headline: { en: '', ne: '' } } }, after: { hero: { headline: { en: 'Rooms on the lake' } } } });
    expect(audits[1]).toMatchObject({ before: { template: 'classic' }, after: { template: 'courtyard' } });

    // The chosen room, in order, with its text
    const site = await getSiteContent(ctx(), 'draft', 'en');

    expect(site!.rooms).toEqual([{ id: ids.dlx, name: 'Deluxe lake view', maxOccupancy: 3, description: { en: 'Balcony over the water.', ne: '' }, image: null }]);
  });

  it('refuses content naming another property\'s room type or a photo not in the library', async () => {
    const foreign = await call(saveWebsite, { section: 'rooms', value: [{ roomTypeId: ids.otherType }] });

    expect(foreign).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { rooms: ['room_type'] } } });

    const missing = await call(saveWebsite, { section: 'gallery', value: [{ mediaId: crypto.randomUUID(), alt: { en: 'x', ne: '' } }] });

    expect(missing).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { image: ['missing'] } } });

    const invalid = await call(saveWebsite, { section: 'contact', value: { phone: 'call us', email: 'not-an-email' } });

    expect(invalid).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
    expect(await systemTransaction(db(), tx => tx.select().from(website))).toHaveLength(0);
  });

  it('publishes a whole copy, refuses a draft changed since it was read, and unpublishes keeping the copy', async () => {
    const first = await must(saveWebsite, { section: 'amenities', value: ['wifi', 'breakfast'] });
    // An address doesn't change the draft (Unit 10.2), so the draft read above is still current
    await must(setWebsiteAddress, { slug: 'fewa' });
    const published = await must(publishWebsite, { draftSavedAt: first.savedAt });
    let row = await siteRow();

    expect(row).toMatchObject({ published: true, publishedTemplate: 'classic', publishedBy: 'user_gm' });
    expect(row.publishedAt!.toISOString()).toBe(published.publishedAt);
    expect(row.publishedContent).toEqual(row.content);

    // A later edit stays in the draft; publishing with the stale save time is refused
    await must(saveWebsite, { section: 'amenities', value: ['wifi'] });

    expect(await call(publishWebsite, { draftSavedAt: first.savedAt })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    const editor = await getWebsiteEditor(ctx());

    expect(editor.unpublishedChanges).toBe(true);
    expect((await getSiteContent(ctx(), 'published', 'en'))!.content.amenities).toEqual(['wifi', 'breakfast']);

    await must(unpublishWebsite, {});
    row = await siteRow();

    expect(row.published).toBe(false);
    expect(row.publishedContent).not.toBeNull();
    expect(await call(unpublishWebsite, {})).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    const actions = await systemTransaction(db(), tx => tx.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.orgId, ORG)).orderBy(auditLog.at));

    expect(actions.map(a => a.action)).toEqual(['website.save', 'website.set_address', 'website.publish', 'website.save', 'website.unpublish']);
  });

  it('turns an upload upright, resizes it to two WebP copies without metadata, and deletes the original', async () => {
    const original = await jpeg(3200, 2400);
    const { key, result } = await upload(original);

    expect(result.ok).toBe(true);
    // Orientation 6 is a quarter turn: the stored photo is portrait, its long edge capped at 2,400
    expect(result.data).toMatchObject({ width: 1800, height: 2400, smallWidth: 900, smallHeight: 1200 });
    expect(h.objects.has(key)).toBe(false);

    const [row] = await systemTransaction(db(), tx => tx.select().from(websiteMedia));
    for (const copy of [row!.largeKey, row!.smallKey]) {
      expect(copy).toMatch(new RegExp(`^org/${ORG}/property/${ids.property}/website_image/[0-9a-f-]{36}\\.webp$`));

      const meta = await sharp(h.objects.get(copy)!).metadata();

      expect(meta).toMatchObject({ format: 'webp' });
      expect(meta.exif).toBeUndefined();
      expect(meta.orientation).toBeUndefined();
    }
    const audit = await systemTransaction(db(), tx => tx.select().from(auditLog).where(eq(auditLog.action, 'website.media.add')));

    expect(audit).toHaveLength(1);
  });

  it('refuses a file that is not what it says, an image too small, and another property\'s key', async () => {
    const fake = await upload(new TextEncoder().encode('<svg onload="alert(1)"></svg>'), 'image/png');

    expect(fake.result).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { key: ['type'] } } });

    const tiny = await upload(await sharp({ create: { width: 400, height: 300, channels: 3, background: '#000' } }).jpeg().toBuffer().then(b => new Uint8Array(b)));

    expect(tiny.result).toMatchObject({ ok: false, error: { fieldErrors: { key: ['small'] } } });

    const foreign = await call(addWebsitePhoto, { key: `org/${OTHER}/property/${ids.otherProperty}/website_upload/${crypto.randomUUID()}.jpg` });

    expect(foreign).toMatchObject({ ok: false, error: { fieldErrors: { key: ['foreign'] } } });
    expect(await systemTransaction(db(), tx => tx.select().from(websiteMedia))).toHaveLength(0);
  });

  it('keeps a photo the draft or the published copy uses, and removes one neither uses', async () => {
    const { result } = await upload(await jpeg(1600, 1200));
    const photo = result.data.id as string;
    await must(saveWebsite, { section: 'gallery', value: [{ mediaId: photo, alt: { en: 'Boats at dawn', ne: '' } }] });
    const site = await getSiteContent(ctx(), 'draft', 'en');

    expect(site!.photos[photo]).toEqual({ width: 1200, height: 1600, smallWidth: 900, smallHeight: 1200 });

    await must(setWebsiteAddress, { slug: 'fewa' });
    const saved = await must(publishWebsite, { draftSavedAt: null });

    expect(saved.publishedAt).toBeTruthy();
    expect(await call(removeWebsitePhoto, { mediaId: photo })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { mediaId: ['in_use'] } } });

    // Out of the draft, still in the published copy
    await must(saveWebsite, { section: 'gallery', value: [] });

    expect(await call(removeWebsitePhoto, { mediaId: photo })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    await must(publishWebsite, { draftSavedAt: null });
    await must(removeWebsitePhoto, { mediaId: photo });

    expect(await systemTransaction(db(), tx => tx.select().from(websiteMedia))).toHaveLength(0);
    expect(h.objects.size).toBe(0);
  });

  it('is for GMs and org admins only, and never reaches another group\'s site', async () => {
    as('user_desk');

    expect(await call(saveWebsite, { section: 'template', value: 'horizon' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call(publishWebsite, { draftSavedAt: null })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await requestWebsitePhotoUpload({ propertySlug: 'pokhara', propertyId: ids.property, input: { contentType: 'image/jpeg', bytes: 1000 } })).toBeNull();

    as('user_owner');
    await must(saveWebsite, { section: 'template', value: 'horizon' });

    // Another group's slug is not found for this session
    expect(await call(saveWebsite, { section: 'template', value: 'classic' }, 'elsewhere', ids.otherProperty)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    const rows = await systemTransaction(db(), tx => tx.select({ orgId: website.orgId, template: website.template }).from(website));

    expect(rows).toEqual([{ orgId: ORG, template: 'horizon' }]);
  });
});
