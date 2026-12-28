import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auditLog, importBatch, importRow, importTemplate, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { saveImportMapping, saveImportTemplate } from './actions';
import { mapRow } from './fields';
import { getImport } from './queries';
import { suggestMapping } from './suggest';

const h = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined, session: {} as Record<string, unknown> }));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const OTHER_ORG = 'org_other';
const as = (userId: string, orgRole = 'org:member', orgId = ORG) => {
  h.session = { userId, orgId, orgRole };
};
const MENU_COLUMNS = ['Item', 'Section', 'Rate', 'Veg?', 'Account'];
const MENU_ROWS = [['Chicken momo', 'Mains', '450.50', 'no', 'food'], ['Masala tea', 'Drinks', 'Rs 80', 'veg', 'bev']];
const MENU_MAPPING = { name: { column: 'Item' }, category: { column: 'Section' }, price: { column: 'Rate' }, is_veg: { column: 'Veg?' }, charge_code: { column: 'Account' } };

describe('column mapping and templates (Unit 6.2)', () => {
  let kathmandu: string;
  let batchId: string;
  const db = () => h.testDb!.db;
  const batchRow = async (id: string) => (await db().select().from(importBatch).where(eq(importBatch.id, id)))[0]!;
  const map = (input: Record<string, unknown>) => saveImportMapping({ input: { batchId, templateId: null, ...input } });
  const saveTemplate = (input: Record<string, unknown>) => saveImportTemplate({ input: { entity: 'menu_items', ...input } });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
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
      const pokhara = rows.find(r => r.slug === 'pokhara')!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: kathmandu, userId: 'user_gm', role: 'general_manager', grantedBy: 'user_owner' },
        { orgId: ORG, propertyId: kathmandu, userId: 'user_fd', role: 'front_desk', grantedBy: 'user_owner' },
      ]);
      const batches = await tx.insert(importBatch).values([
        { orgId: ORG, propertyId: kathmandu, entity: 'menu_items', status: 'parsed', fileKey: 'k', fileName: 'menu.csv', fileFormat: 'csv', fileBytes: 90, columns: MENU_COLUMNS, counts: { rows: 2 }, createdBy: 'user_gm' },
        { orgId: ORG, propertyId: pokhara, entity: 'menu_items', status: 'parsed', fileKey: 'k2', fileName: 'menu.csv', fileFormat: 'csv', fileBytes: 90, columns: MENU_COLUMNS, counts: { rows: 2 }, createdBy: 'user_owner' },
      ]).returning({ id: importBatch.id, propertyId: importBatch.propertyId });
      batchId = batches.find(b => b.propertyId === kathmandu)!.id;
      await tx.insert(importRow).values(MENU_ROWS.map((raw, i) => ({ orgId: ORG, batchId, rowNo: i + 2, raw })));
    });
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('saves a complete mapping, drops formats that mean nothing for a field, and audits it', async () => {
    as('user_gm');

    expect(await map({ mapping: { ...MENU_MAPPING, code: { column: 'Item', format: 'dmy' } } })).toEqual({ ok: true, data: { batchId } });
    expect(await batchRow(batchId)).toMatchObject({ status: 'parsed', mapping: { ...MENU_MAPPING, code: { column: 'Item' } }, templateId: null });
    expect((await db().select().from(auditLog).where(eq(auditLog.action, 'import.map')))[0]).toMatchObject({ actorUserId: 'user_gm', entityId: batchId });
  });

  it('refuses a mapping that leaves a required field out or names a column the file hasn\'t', async () => {
    as('user_gm');
    const { price: _, ...noPrice } = MENU_MAPPING;

    expect(await map({ mapping: { ...noPrice, description: { column: 'Notes' } } })).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_ERROR', fieldErrors: { price: ['required'], description: ['column'] } },
    });
    expect((await batchRow(batchId)).mapping).toBeNull();
  });

  it('maps only batches that are read and not importing, and only the user\'s own', async () => {
    as('user_fd');

    expect(await map({ mapping: MENU_MAPPING })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_other', 'org:admin', OTHER_ORG);

    expect(await map({ mapping: MENU_MAPPING })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });

    await db().update(importBatch).set({ status: 'committing' }).where(eq(importBatch.id, batchId));
    as('user_gm');

    expect(await map({ mapping: MENU_MAPPING })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('re-mapping a checked batch takes it back to read', async () => {
    await db().update(importBatch).set({ status: 'validated' }).where(eq(importBatch.id, batchId));
    as('user_gm');

    expect(await map({ mapping: MENU_MAPPING })).toMatchObject({ ok: true });
    expect((await batchRow(batchId)).status).toBe('parsed');
  });

  it('round-trips a template: saved by name, replaced by the same name in any case, applied to the next file', async () => {
    as('user_gm');
    const first = await saveTemplate({ name: 'Old POS menu', mapping: { name: { column: 'Item' }, price: { column: 'Rate' } } });

    expect(first).toMatchObject({ ok: true, data: { replaced: false } });

    const templateId = (first as { data: { templateId: string } }).data.templateId;

    expect(await saveTemplate({ name: 'old pos MENU', mapping: MENU_MAPPING })).toEqual({ ok: true, data: { templateId, replaced: true } });
    expect(await db().select({ name: importTemplate.name, mapping: importTemplate.mapping }).from(importTemplate)).toEqual([{ name: 'old pos MENU', mapping: MENU_MAPPING }]);

    // The detail page lists the group's templates for the kind, and the batch remembers the one it used
    const { requireOrgContext } = await import('@/server/tenant');
    const detail = await getImport(await requireOrgContext(), batchId);

    expect(detail?.templates).toEqual([{ id: templateId, name: 'old pos MENU', mapping: MENU_MAPPING }]);
    expect(detail?.currency).toBe('NPR');
    expect(await map({ mapping: detail!.templates[0]!.mapping, templateId })).toMatchObject({ ok: true });
    expect((await batchRow(batchId)).templateId).toBe(templateId);

    // Applied to the file, the template reads prices in the property's currency
    expect(detail!.preview.map(row => mapRow('menu_items', detail!.templates[0]!.mapping, detail!.columns, row.cells, { currency: detail!.currency, country: detail!.country }).values)).toEqual([
      { name: 'Chicken momo', category: 'Mains', price: '45050', is_veg: false, charge_code: 'FOOD' },
      { name: 'Masala tea', category: 'Drinks', price: '8000', is_veg: true, charge_code: 'BEV' },
    ]);
  });

  it('refuses templates with unknown fields or nothing in them, and another kind\'s template on a batch', async () => {
    as('user_gm');

    expect(await saveTemplate({ name: 'Bad', mapping: { colour: { column: 'Item' } } })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { colour: ['unknown'] } } });
    expect(await saveTemplate({ name: 'Empty', mapping: {} })).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    const rooms = await saveImportTemplate({ input: { entity: 'rooms', name: 'Rooms', mapping: { room_number: { column: 'Room' } } } });
    const roomsTemplate = (rooms as { data: { templateId: string } }).data.templateId;

    expect(await map({ mapping: MENU_MAPPING, templateId: roomsTemplate })).toMatchObject({ ok: false, error: { fieldErrors: { templateId: ['unknown'] } } });
  });

  it('keeps templates to their group', async () => {
    as('user_gm');
    await saveTemplate({ name: 'Old POS menu', mapping: MENU_MAPPING });
    as('user_other', 'org:admin', OTHER_ORG);
    await saveTemplate({ name: 'Old POS menu', mapping: { name: { column: 'Dish' } } });

    expect(await db().select({ orgId: importTemplate.orgId }).from(importTemplate).orderBy(importTemplate.orgId)).toEqual([{ orgId: ORG }, { orgId: OTHER_ORG }]);
  });

  it('suggests a complete mapping for the file as exported', () => {
    expect(suggestMapping('menu_items', MENU_COLUMNS, MENU_ROWS)).toEqual(MENU_MAPPING);
  });
});
