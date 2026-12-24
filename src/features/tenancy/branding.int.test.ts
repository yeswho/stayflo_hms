import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { requestLogoUpload, updateBranding } from './actions';
import { getBranding } from './queries';
import { loadPrintBranding } from './service/branding';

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
vi.mock('@/server/storage', async (original) => {
  const actual = await original<typeof import('@/server/storage')>();
  return {
    ...actual,
    storageConfigured: async () => true,
    newObjectKey: async (scope: { orgId: string; propertyId: string | null }, kind: 'org_logo', contentType: string) =>
      `${actual.keyPrefix(scope, kind)}00000000-0000-4000-8000-00000000000${contentType === 'image/png' ? '1' : '2'}.${contentType === 'image/png' ? 'png' : 'jpg'}`,
    presignUpload: async (_scope: unknown, _kind: unknown, key: string) => `https://bucket.example/${key}?signed`,
    getObjectBytes: async (_scope: unknown, _kind: unknown, key: string) => {
      const bytes = h.objects.get(key);
      if (!bytes) {
        throw new Error('NoSuchKey');
      }
      return bytes;
    },
  };
});

const ORG = 'org_himalaya';
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]);
const key = (n: number, ext = 'png') => `org/${ORG}/org_logo/00000000-0000-4000-8000-00000000000${n}.${ext}`;
const as = (userId: string, orgRole = 'org:member') => {
  h.session = { userId, orgId: ORG, orgRole };
};
const db = () => h.testDb!.db;
const brandingRow = async () => (await db().select({ branding: organization.branding }).from(organization).where(eq(organization.id, ORG)))[0]!.branding;
const save = (input: Record<string, unknown>) => updateBranding({ input: { logoKey: null, primaryColor: null, invoiceFooter: null, ...input } });

describe('white-label branding (Unit 7.4)', () => {
  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.objects.clear();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya Hotels', clerkUpdatedAt: 0 });
      await tx.insert(orgMember).values(['user_owner', 'user_gm'].map(userId => ({ orgId: ORG, userId, clerkRole: userId === 'user_owner' ? 'org:admin' : 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [ktm] = await tx.insert(property).values({ orgId: ORG, slug: 'ktm', name: 'Kathmandu', currentBusinessDate: '2026-12-01' }).returning({ id: property.id });
      await tx.insert(propertyMember).values({ orgId: ORG, propertyId: ktm!.id, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' });
    });
    as('user_owner', 'org:admin');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('lets an org admin save a logo, colour and footer, audited with before and after', async () => {
    h.objects.set(key(1), PNG);

    const result = await save({ logoKey: key(1), primaryColor: '#1D4ED8', invoiceFooter: 'Thank you for staying with us.' });

    expect(result).toEqual({ ok: true, data: { hasLogo: true, primaryColor: '#1d4ed8', invoiceFooter: 'Thank you for staying with us.' } });
    expect(await brandingRow()).toEqual({ logoKey: key(1), primaryColor: '#1d4ed8', invoiceFooter: 'Thank you for staying with us.' });

    const [row] = await db().select().from(auditLog).where(eq(auditLog.action, 'branding.update'));

    expect(row).toMatchObject({ orgId: ORG, actorUserId: 'user_owner', entityType: 'organization', entityId: ORG, before: {} });

    // Clearing removes each part
    await save({});

    expect(await brandingRow()).toEqual({});
  });

  it('inlines the logo for printing, and leaves out a logo it can\'t read', async () => {
    h.objects.set(key(1), PNG);
    await save({ logoKey: key(1), primaryColor: '#1d4ed8', invoiceFooter: 'Bank: NIC Asia' });

    const branding = await tenantTransaction(db(), { orgId: ORG }, tx => loadPrintBranding(tx, ORG));

    expect(branding).toEqual({ logoDataUri: `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`, primaryColor: '#1d4ed8', footer: 'Bank: NIC Asia' });

    h.objects.clear();

    expect((await tenantTransaction(db(), { orgId: ORG }, tx => loadPrintBranding(tx, ORG))).logoDataUri).toBeNull();
    expect((await getBranding({ scope: 'org', orgId: ORG, userId: 'user_owner', orgRole: 'org:admin', impersonatorUserId: null, grants: [], requestId: 'r' })).logoUrl).toMatch(/^\/dashboard\/branding\/logo\?v=[0-9a-f]{12}$/);
  });

  it('refuses a logo from elsewhere, one that never uploaded, and a file that isn\'t the image it claims', async () => {
    expect(await save({ logoKey: `org/org_other/org_logo/00000000-0000-4000-8000-000000000001.png` })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { logoKey: ['foreign'] } } });
    expect(await save({ logoKey: key(1) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { logoKey: ['missing'] } } });

    h.objects.set(key(2, 'jpg'), PNG);

    expect(await save({ logoKey: key(2, 'jpg') })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { logoKey: ['type'] } } });

    h.objects.set(key(3), new TextEncoder().encode('<svg onload="alert(1)"/>'));

    expect(await save({ logoKey: key(3) })).toMatchObject({ ok: false, error: { fieldErrors: { logoKey: ['type'] } } });
    expect(await brandingRow()).toEqual({});
  });

  it('refuses a colour too light to print', async () => {
    expect(await save({ primaryColor: '#fde047' })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { primaryColor: ['contrast'] } } });
  });

  it('keeps branding to org admins: a general manager can neither save nor get an upload link', async () => {
    as('user_gm');

    expect(await save({ primaryColor: '#1d4ed8' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await requestLogoUpload({ contentType: 'image/png', bytes: 1000 })).toBeNull();

    as('user_owner', 'org:admin');

    expect(await requestLogoUpload({ contentType: 'image/png', bytes: 1000 })).toEqual({ key: key(1), url: `https://bucket.example/${key(1)}?signed` });
    expect(await requestLogoUpload({ contentType: 'image/svg+xml', bytes: 1000 })).toBeNull();
    expect(await requestLogoUpload({ contentType: 'image/png', bytes: 2 * 1024 * 1024 })).toBeNull();
  });
});
