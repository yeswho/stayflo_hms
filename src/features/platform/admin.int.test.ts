import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, organization, property, reportExport, storageTarget } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { adminOverview, storageSettings } from './adminQueries';
import { activateStorageTarget, applyStorageCors, deleteStorageTarget, saveStorageTarget, testStorageTarget } from './storageActions';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  user: null as null | { id: string; publicMetadata: Record<string, unknown> },
  probe: vi.fn(),
  cors: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session, currentUser: async () => h.user }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
vi.mock('@/server/origin', () => ({ publicOrigin: async () => 'https://app.test' }));
vi.mock('./service/storageProbe', () => ({ probeTarget: h.probe, putBucketCors: h.cors }));
vi.mock('./service/broker', () => ({
  bullBroker: {
    ping: async () => true,
    revive: async () => 'missing',
    snapshot: async () => ({ redis: { ok: true, endpoint: 'test', latencyMs: 1, version: '7', uptimeSeconds: 1, usedMemory: null, maxMemory: null, clients: 1, evictionPolicy: 'noeviction' }, queues: [], schedulers: [] }),
  },
}));

const ORG = 'org_himalaya';
const PASSED = { ok: true, steps: [{ step: 'put', ok: true, error: null }] };
const db = () => h.testDb!.db as unknown as DbExecutor;

function signIn(role: 'support' | 'superadmin') {
  h.session = { userId: 'user_staff' };
  h.user = { id: 'user_staff', publicMetadata: { platformRole: role } };
}

const b2 = (overrides: Record<string, unknown> = {}) => ({
  create: true,
  id: 'b2-main',
  label: 'Backblaze main',
  provider: 'backblaze',
  endpoint: 'https://s3.us-west-004.backblazeb2.com/',
  region: '',
  bucket: 'stayflo-files',
  accessKeyId: '004keyid',
  secretAccessKey: 'app-key',
  ...overrides,
});

describe('platform admin: overview and storage settings', () => {
  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_KEY', Buffer.alloc(32, 3).toString('base64'));
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    signIn('superadmin');
    h.probe.mockReset().mockResolvedValue(PASSED);
    h.cors.mockReset().mockResolvedValue(undefined);
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await h.testDb?.close();
  });

  it('adds a Backblaze target with the region from its endpoint and the secret sealed, never shown again', async () => {
    expect(await saveStorageTarget({ input: b2() })).toEqual({ ok: true, data: { id: 'b2-main' } });

    const [row] = await db().select().from(storageTarget);

    expect(row).toMatchObject({ provider: 'backblaze', endpoint: 'https://s3.us-west-004.backblazeb2.com', region: 'us-west-004', forcePathStyle: true, isActive: false, createdBy: 'user_staff' });
    expect(row!.secretCiphertext).not.toContain('app-key');

    const view = await storageSettings({ scope: 'platform', userId: 'user_staff', platformRole: 'superadmin', requestId: 'r' });

    expect(view.targets).toEqual([expect.objectContaining({ id: 'b2-main', secretReadable: true, lastTest: null, files: 0, active: false })]);
    expect(JSON.stringify(view)).not.toContain('app-key');
    expect(view.origin).toBe('https://app.test');

    // Taken ids, a reserved id, a non-Backblaze endpoint
    expect(await saveStorageTarget({ input: b2() })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { id: ['taken'] } } });
    expect(await saveStorageTarget({ input: b2({ id: 'env' }) })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { id: ['id_reserved'] } } });
    expect(await saveStorageTarget({ input: b2({ id: 'b2-two', endpoint: 'https://example.com' }) })).toMatchObject({ ok: false, error: { fieldErrors: { endpoint: ['backblaze_endpoint'] } } });
  });

  it('uses a target only after it passes a test, and goes back to the env bucket on request', async () => {
    await saveStorageTarget({ input: b2() });

    expect(await activateStorageTarget({ input: { id: 'b2-main' } })).toMatchObject({ ok: false, error: { fieldErrors: { id: ['untested'] } } });

    h.probe.mockResolvedValueOnce({ ok: false, steps: [{ step: 'presigned_put', ok: false, error: 'InvalidArgument: Unsupported header x-amz-checksum-crc32' }] });

    expect(await testStorageTarget({ input: { id: 'b2-main' } })).toMatchObject({ ok: true, data: { ok: false } });
    expect((await db().select().from(storageTarget))[0]).toMatchObject({ lastTestOk: false, lastTestError: 'presigned_put: InvalidArgument: Unsupported header x-amz-checksum-crc32' });
    expect(await activateStorageTarget({ input: { id: 'b2-main' } })).toMatchObject({ ok: false });

    await testStorageTarget({ input: { id: 'b2-main' } });

    // The probe got the decrypted target
    expect(h.probe).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'b2-main', secretAccessKey: 'app-key', region: 'us-west-004' }), 'https://app.test');
    expect(await activateStorageTarget({ input: { id: 'b2-main' } })).toEqual({ ok: true, data: { active: 'b2-main' } });
    expect((await db().select().from(storageTarget))[0]!.isActive).toBe(true);

    // Changing the key needs a new test, and the active target can't be deleted
    await saveStorageTarget({ input: b2({ create: false, accessKeyId: '004newkey', secretAccessKey: '' }) });

    expect((await db().select().from(storageTarget))[0]).toMatchObject({ lastTestOk: null, accessKeyId: '004newkey' });
    expect(await deleteStorageTarget({ input: { id: 'b2-main' } })).toMatchObject({ ok: false, error: { fieldErrors: { id: ['active'] } } });

    expect(await activateStorageTarget({ input: { id: 'env' } })).toEqual({ ok: true, data: { active: 'env' } });
    expect((await db().select().from(storageTarget))[0]!.isActive).toBe(false);

    const actions = (await db().select({ action: auditLog.action, actorType: auditLog.actorType }).from(auditLog)).map(row => row.action);

    expect(actions).toEqual(expect.arrayContaining(['storage.target_create', 'storage.target_test', 'storage.target_activate', 'storage.target_update']));
  });

  it('keeps a target that holds files on its bucket, and won\'t delete it', async () => {
    await saveStorageTarget({ input: b2() });
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 });
      const [hotel] = await tx.insert(property).values({ orgId: ORG, slug: 'ktm', name: 'Kathmandu', currentBusinessDate: '2026-12-13' }).returning({ id: property.id });
      await tx.insert(reportExport).values([
        { orgId: ORG, propertyId: hotel!.id, report: 'revenue', fromDate: '2026-12-01', toDate: '2026-12-01', format: 'csv', status: 'succeeded', fileKey: `b2-main:org/${ORG}/property/${hotel!.id}/report_export/x.csv`, requestedBy: 'u' },
        { orgId: ORG, propertyId: hotel!.id, report: 'revenue', fromDate: '2026-12-01', toDate: '2026-12-01', format: 'csv', status: 'succeeded', fileKey: `org/${ORG}/property/${hotel!.id}/report_export/y.csv`, requestedBy: 'u' },
      ]);
    });

    const view = await storageSettings({ scope: 'platform', userId: 'user_staff', platformRole: 'superadmin', requestId: 'r' });

    expect(view.targets[0]!.files).toBe(1);
    expect(view.env.files).toBe(1);

    expect(await saveStorageTarget({ input: b2({ create: false, bucket: 'other-bucket', secretAccessKey: '' }) })).toMatchObject({ ok: false, error: { fieldErrors: { bucket: ['in_use'] } } });
    expect(await saveStorageTarget({ input: b2({ create: false, label: 'Renamed', secretAccessKey: '' }) })).toMatchObject({ ok: true });
    expect(await deleteStorageTarget({ input: { id: 'b2-main' } })).toMatchObject({ ok: false, error: { fieldErrors: { id: ['in_use', '1'] } } });
  });

  it('applies CORS for the given origins, and reports a provider refusal', async () => {
    await saveStorageTarget({ input: b2() });

    expect(await applyStorageCors({ input: { id: 'b2-main', origins: ['https://app.test/'] } })).toEqual({ ok: true, data: { id: 'b2-main', origins: ['https://app.test'] } });
    expect(h.cors).toHaveBeenCalledWith(expect.objectContaining({ bucket: 'stayflo-files' }), ['https://app.test']);

    h.cors.mockRejectedValueOnce(new Error('AccessDenied'));

    expect(await applyStorageCors({ input: { id: 'b2-main', origins: ['https://app.test'] } })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { origins: ['refused'] } } });
    expect(await applyStorageCors({ input: { id: 'b2-main', origins: ['ftp://x'] } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });
  });

  it('lets support read but not change storage, and audits the refusal', async () => {
    signIn('support');

    expect(await saveStorageTarget({ input: b2() })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await db().select().from(storageTarget)).toHaveLength(0);
    expect(await db().select().from(auditLog).where(eq(auditLog.outcome, 'denied'))).toEqual([expect.objectContaining({ action: 'platform.settings.manage', reason: 'storage.target_save' })]);
  });

  it('flags properties whose business date has left the calendar', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
    const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 });
      await tx.insert(property).values([
        { orgId: ORG, slug: 'ahead', name: 'Ahead', currentBusinessDate: shift(2), timezone: 'Asia/Kathmandu' },
        { orgId: ORG, slug: 'today', name: 'Today', currentBusinessDate: today, timezone: 'Asia/Kathmandu' },
        { orgId: ORG, slug: 'yesterday', name: 'Yesterday', currentBusinessDate: shift(-1), timezone: 'Asia/Kathmandu' },
        { orgId: ORG, slug: 'behind', name: 'Behind', currentBusinessDate: shift(-5), timezone: 'Asia/Kathmandu' },
      ]);
    });

    const overview = await adminOverview({ scope: 'platform', userId: 'user_staff', platformRole: 'support', requestId: 'r' });

    expect(overview.dates.map(date => [date.slug, date.days])).toEqual([['ahead', 2], ['behind', -5]]);
    expect(overview.counts).toMatchObject({ organizations: 1, properties: 4 });
    expect(overview.keyring).toBe(true);
    expect(overview.storage).toEqual({ active: null, env: false, ready: null });
  });
});
