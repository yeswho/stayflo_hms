import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, importBatch, importRow, organization, orgMember, outbox, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { createImport, discardImport, requestImportUpload } from './actions';
import { CSV_TYPE, XLSX_TYPE } from './model';
import { getImport, importTargets, listImports } from './queries';
import { parseBatch } from './service/batches';

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
  /** The fake bucket: key → bytes. */
  objects: new Map<string, Uint8Array>(),
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));
// Keys and scope checks are the real ones; only the bucket is faked
// A configured env bucket, so new references are bare keys on it (the transfers themselves are faked below)
vi.mock('@/libs/StorageEnv', async importOriginal => ({
  ...await importOriginal<typeof import('@/libs/StorageEnv')>(),
  loadStorageConfig: () => ({ endpoint: 'https://bucket.test', region: 'auto', bucket: 'stayflo', accessKeyId: 'test', secretAccessKey: 'test' }),
}));
vi.mock('@/server/storage', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/server/storage')>();
  return {
    ...real,
    presignUpload: async (_scope: unknown, _kind: unknown, key: string) => `https://bucket.example/${key}?signed`,
    objectSize: async (_scope: unknown, _kind: unknown, key: string) => h.objects.get(key)?.byteLength ?? null,
    getObjectBytes: async (_scope: unknown, _kind: unknown, key: string) => h.objects.get(key)!,
  };
});

const ORG = 'org_himalaya';
const OTHER_ORG = 'org_other';
const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};
const utf8 = (text: string) => new TextEncoder().encode(text);
const ROOMS_CSV = utf8('﻿Room,Type,Floor\n101,DLX,1\n\n102,DLX,1\n103,STE,2\n\n');

describe('import batches, upload and parse (Unit 6.1)', () => {
  let kathmandu: string;
  let pokhara: string;
  const db = () => h.testDb!.db;
  const asOrg = <T>(fn: (tx: DbExecutor) => Promise<T>, orgId = ORG) => tenantTransaction(db(), { orgId }, fn);
  const parse = (batchId: string, orgId = ORG) => asOrg(tx => parseBatch(tx, orgId, batchId), orgId);
  const batchRow = async (id: string) => (await db().select().from(importBatch).where(eq(importBatch.id, id)))[0]!;

  /** Asks for an upload URL, "uploads" the bytes to the fake bucket, then opens the batch. */
  async function upload(file: { entity: string; propertyId: string | null; fileName: string; bytes: Uint8Array; contentType?: string }) {
    const contentType = file.contentType ?? CSV_TYPE;
    const meta = { entity: file.entity, propertyId: file.propertyId, fileName: file.fileName, contentType, bytes: file.bytes.byteLength };
    const target = await requestImportUpload(meta);
    if (!target) {
      return { ok: false as const, refused: 'upload' as const };
    }
    h.objects.set(target.key, file.bytes);
    const result = await createImport({ input: { ...meta, fileKey: target.key }, idempotencyKey: crypto.randomUUID() });
    return { ...result, key: target.key };
  }

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    h.objects.clear();
    const member = (orgId: string, userId: string, clerkRole = 'org:member') =>
      ({ orgId, userId, clerkRole, status: 'active' as const, clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 });
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values([{ id: ORG, name: 'Himalaya', clerkUpdatedAt: 0 }, { id: OTHER_ORG, name: 'Other', clerkUpdatedAt: 0 }]);
      await tx.insert(orgMember).values([member(ORG, 'user_owner', 'org:admin'), member(ORG, 'user_gm'), member(ORG, 'user_fd'), member(OTHER_ORG, 'user_other', 'org:admin')]);
      const rows = await tx.insert(property).values([
        { orgId: ORG, slug: 'kathmandu', name: 'Kathmandu Thamel', currentBusinessDate: '2026-12-08' },
        { orgId: ORG, slug: 'pokhara', name: 'Pokhara Lakeside', currentBusinessDate: '2026-12-08' },
        { orgId: OTHER_ORG, slug: 'other', name: 'Other', currentBusinessDate: '2026-12-08' },
      ]).returning({ id: property.id, slug: property.slug });
      kathmandu = rows.find(r => r.slug === 'kathmandu')!.id;
      pokhara = rows.find(r => r.slug === 'pokhara')!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: kathmandu, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: kathmandu, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('opens a batch for an uploaded file, queues the parse, and stages its rows with sheet row numbers', async () => {
    as('user_gm');
    const result = await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes: ROOMS_CSV });

    expect(result).toMatchObject({ ok: true, key: expect.stringMatching(new RegExp(`^org/${ORG}/property/${kathmandu}/import_file/[0-9a-f-]+\\.csv$`)) });

    const batchId = (result as { data: { batchId: string } }).data.batchId;

    expect(await batchRow(batchId)).toMatchObject({ status: 'uploaded', entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', fileFormat: 'csv', createdBy: 'user_gm' });
    expect(await db().select({ topic: outbox.topic, payload: outbox.payload, orgId: outbox.orgId }).from(outbox)).toEqual([{ topic: 'import.parse', payload: { batchId }, orgId: ORG }]);
    expect((await db().select().from(auditLog).where(eq(auditLog.action, 'import.create')))[0]).toMatchObject({ actorUserId: 'user_gm', entityId: batchId });

    expect(await parse(batchId)).toEqual({ batchId, rows: 3 });
    expect(await batchRow(batchId)).toMatchObject({ status: 'parsed', columns: ['Room', 'Type', 'Floor'], counts: { rows: 3, skippedEmpty: 1 }, error: null });
    expect(await db().select({ rowNo: importRow.rowNo, raw: importRow.raw, status: importRow.status }).from(importRow).orderBy(importRow.rowNo)).toEqual([
      { rowNo: 2, raw: ['101', 'DLX', '1'], status: 'pending' },
      { rowNo: 4, raw: ['102', 'DLX', '1'], status: 'pending' },
      { rowNo: 5, raw: ['103', 'STE', '2'], status: 'pending' },
    ]);

    // A redelivered job finds the batch parsed and leaves it alone
    expect(await parse(batchId)).toEqual({ batchId, skipped: 'parsed' });
    expect(await db().select().from(importRow)).toHaveLength(3);
  });

  it('stages an XLSX file\'s first sheet', async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Menu');
    sheet.addRow(['name', 'price', 'veg']);
    sheet.addRow(['Chicken momo', 450.5, 'no']);
    as('user_owner', 'org:admin');
    const result = await upload({ entity: 'menu_items', propertyId: pokhara, fileName: 'Menu 2026.xlsx', bytes: new Uint8Array(await workbook.xlsx.writeBuffer()), contentType: XLSX_TYPE });
    const batchId = (result as { data: { batchId: string } }).data.batchId;

    await parse(batchId);

    expect(await batchRow(batchId)).toMatchObject({ status: 'parsed', fileFormat: 'xlsx', columns: ['name', 'price', 'veg'] });
    expect((await db().select({ raw: importRow.raw }).from(importRow))[0]!.raw).toEqual(['Chicken momo', '450.5', 'no']);
  });

  it('imports guests for the whole group, with keys outside any property', async () => {
    as('user_gm');
    const result = await upload({ entity: 'guests', propertyId: null, fileName: 'guests.csv', bytes: utf8('first,last\nAsha,Gurung\n') });

    expect(result).toMatchObject({ ok: true, key: expect.stringMatching(new RegExp(`^org/${ORG}/import_file/`)) });
    expect(await batchRow((result as { data: { batchId: string } }).data.batchId)).toMatchObject({ entity: 'guests', propertyId: null });

    // Guests need no property; everything else needs one
    expect(await requestImportUpload({ entity: 'guests', propertyId: kathmandu, fileName: 'g.csv', contentType: CSV_TYPE, bytes: 10 })).toBeNull();
    expect(await requestImportUpload({ entity: 'rooms', propertyId: null, fileName: 'r.csv', contentType: CSV_TYPE, bytes: 10 })).toBeNull();
  });

  describe('permissions', () => {
    it('refuses staff without import.manage, and audits the denial', async () => {
      as('user_fd');

      expect(await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes: ROOMS_CSV })).toEqual({ ok: false, refused: 'upload' });

      const forged = await createImport({ input: { entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', contentType: CSV_TYPE, bytes: 10, fileKey: `org/${ORG}/property/${kathmandu}/import_file/${crypto.randomUUID()}.csv` }, idempotencyKey: crypto.randomUUID() });

      expect(forged).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await db().select().from(auditLog).where(and(eq(auditLog.outcome, 'denied'), eq(auditLog.actorUserId, 'user_fd')))).toHaveLength(1);
    });

    it('keeps a GM to their own property', async () => {
      as('user_gm');

      expect(await requestImportUpload({ entity: 'rooms', propertyId: pokhara, fileName: 'rooms.csv', contentType: CSV_TYPE, bytes: 10 })).toBeNull();

      const key = `org/${ORG}/property/${pokhara}/import_file/${crypto.randomUUID()}.csv`;
      h.objects.set(key, ROOMS_CSV);
      const result = await createImport({ input: { entity: 'rooms', propertyId: pokhara, fileName: 'rooms.csv', contentType: CSV_TYPE, bytes: ROOMS_CSV.byteLength, fileKey: key }, idempotencyKey: crypto.randomUUID() });

      expect(result).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(await importTargets(await ctxOf())).toMatchObject({ properties: [{ id: kathmandu, name: 'Kathmandu Thamel' }], guests: true });
    });
  });

  describe('the upload itself', () => {
    it('refuses a key from another scope or of another type, an unfinished upload, and a size mismatch', async () => {
      as('user_owner', 'org:admin');
      const input = { entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', contentType: CSV_TYPE, bytes: ROOMS_CSV.byteLength };
      const open = (fileKey: string) => createImport({ input: { ...input, fileKey }, idempotencyKey: crypto.randomUUID() });
      const id = crypto.randomUUID();

      expect(await open(`org/${ORG}/property/${pokhara}/import_file/${id}.csv`)).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { fileKey: ['invalid'] } } });
      expect(await open(`org/${ORG}/property/${kathmandu}/import_file/${id}.xlsx`)).toMatchObject({ ok: false, error: { fieldErrors: { fileKey: ['invalid'] } } });
      expect(await open(`org/${ORG}/property/${kathmandu}/import_file/${id}.csv`)).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { fileKey: ['missing'] } } });

      h.objects.set(`org/${ORG}/property/${kathmandu}/import_file/${id}.csv`, utf8('Room\n101\n'));

      expect(await open(`org/${ORG}/property/${kathmandu}/import_file/${id}.csv`)).toMatchObject({ ok: false, error: { fieldErrors: { fileKey: ['size'] } } });
      expect(await db().select().from(importBatch)).toEqual([]);
    });

    it('refuses a file over 20 MB before signing anything', async () => {
      as('user_owner', 'org:admin');

      expect(await requestImportUpload({ entity: 'rooms', propertyId: kathmandu, fileName: 'big.csv', contentType: CSV_TYPE, bytes: 20 * 1024 * 1024 + 1 })).toBeNull();
    });
  });

  describe('one batch in progress per property and kind', () => {
    it('refuses a second until the first is discarded; other kinds and properties are free', async () => {
      as('user_owner', 'org:admin');
      const first = await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes: ROOMS_CSV });
      const firstId = (first as { data: { batchId: string } }).data.batchId;

      expect(await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'again.csv', bytes: ROOMS_CSV })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { entity: ['busy'], batchId: [firstId] } } });
      expect(await upload({ entity: 'rooms', propertyId: pokhara, fileName: 'rooms.csv', bytes: ROOMS_CSV })).toMatchObject({ ok: true });
      expect(await upload({ entity: 'reservations', propertyId: kathmandu, fileName: 'res.csv', bytes: ROOMS_CSV })).toMatchObject({ ok: true });

      await parse(firstId);

      expect(await discardImport({ input: { batchId: firstId } })).toMatchObject({ ok: true });
      expect(await batchRow(firstId)).toMatchObject({ status: 'discarded' });
      expect(await db().select().from(importRow).where(eq(importRow.batchId, firstId))).toEqual([]);
      expect(await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'again.csv', bytes: ROOMS_CSV })).toMatchObject({ ok: true });
    });

    it('holds the slot in the database too, against two uploads racing', async () => {
      const values = { orgId: ORG, propertyId: kathmandu, entity: 'rooms' as const, fileKey: 'k', fileName: 'a.csv', fileFormat: 'csv' as const, fileBytes: 1, createdBy: 'seed' };
      await asOrg(tx => tx.insert(importBatch).values(values));

      await expect(asOrg(tx => tx.insert(importBatch).values(values))).rejects.toMatchObject({ cause: { code: '23505' } });

      await asOrg(tx => tx.insert(importBatch).values({ ...values, status: 'failed', error: 'empty' }));
    });

    it('won\'t discard a batch that has started writing data', async () => {
      as('user_owner', 'org:admin');
      const result = await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes: ROOMS_CSV });
      const batchId = (result as { data: { batchId: string } }).data.batchId;
      await asOrg(tx => tx.update(importBatch).set({ status: 'committing' }).where(eq(importBatch.id, batchId)));

      expect(await discardImport({ input: { batchId } })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { batchId: ['committing'] } } });
    });
  });

  describe('files the engine can\'t read', () => {
    it.each([
      ['a header and no rows', utf8('Room,Type\n\n'), 'empty'],
      ['an unterminated quote', utf8('Room,Note\n101,"oops\n'), 'unreadable'],
    ])('ends the batch as failed for %s', async (_name, bytes, code) => {
      as('user_owner', 'org:admin');
      const result = await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes });
      const batchId = (result as { data: { batchId: string } }).data.batchId;

      expect(await parse(batchId)).toEqual({ batchId, failed: code });
      expect(await batchRow(batchId)).toMatchObject({ status: 'failed', error: code });
      expect(await db().select().from(importRow)).toEqual([]);
    });

    it('fails a batch whose file has gone from the bucket', async () => {
      as('user_owner', 'org:admin');
      const result = await upload({ entity: 'rooms', propertyId: kathmandu, fileName: 'rooms.csv', bytes: ROOMS_CSV });
      h.objects.delete((result as { key: string }).key);

      expect(await parse((result as { data: { batchId: string } }).data.batchId)).toMatchObject({ failed: 'file_missing' });
    });
  });

  describe('reading', () => {
    it('lists only the batches the user may import into, and previews the first 20 rows', async () => {
      as('user_owner', 'org:admin');
      const csv = utf8(`Name\n${Array.from({ length: 25 }, (_, i) => `Guest ${i + 1}`).join('\n')}\n`);
      const kathmanduBatch = (await upload({ entity: 'menu_items', propertyId: kathmandu, fileName: 'menu.csv', bytes: csv }) as { data: { batchId: string } }).data.batchId;
      const pokharaBatch = (await upload({ entity: 'menu_items', propertyId: pokhara, fileName: 'menu.csv', bytes: csv }) as { data: { batchId: string } }).data.batchId;
      await parse(kathmanduBatch);

      as('user_gm');
      const gm = await ctxOf();

      expect((await listImports(gm)).map(b => b.id)).toEqual([kathmanduBatch]);
      expect(await getImport(gm, pokharaBatch)).toBeNull();

      const detail = await getImport(gm, kathmanduBatch);

      expect(detail).toMatchObject({ batch: { status: 'parsed', rows: 25, propertyName: 'Kathmandu Thamel' }, columns: ['Name'] });
      expect(detail!.preview).toHaveLength(20);
      expect(detail!.preview[0]).toEqual({ rowNo: 2, cells: ['Guest 1'] });

      as('user_other', 'org:admin', OTHER_ORG);

      expect(await listImports(await ctxOf())).toEqual([]);
      expect(await getImport(await ctxOf(), kathmanduBatch)).toBeNull();
    });
  });
});

async function ctxOf() {
  const { requireOrgContext } = await import('@/server/tenant');
  return requireOrgContext();
}
