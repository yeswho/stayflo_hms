import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { auditLog, chargeCode, menuItem, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { createMenuCategory, createMenuItem, setMenuCategoryActive, setMenuItemActive, setMenuItemAvailability, updateMenuCategory, updateMenuItem } from './actions';
import { getMenuSetup } from './queries';

// Menu catalog (Unit 5.2, FR-20.2): categories and items, food-and-beverage charge codes only, prices in
// minor units, the kitchen's sold-out switch, and who may do what.

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const as = (userId: string, orgRole = 'org:member') => {
  h.session = { userId, orgId: ORG, orgRole };
};
type Result = { ok: boolean; data?: any; error?: any };

describe('menu catalog (Unit 5.2)', () => {
  const db = () => h.testDb!.db;
  const ids: Record<string, string> = {};
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const item = (extra: object = {}) => ({ categoryId: ids.mains, name: 'Chicken momo', chargeCodeId: ids.FOOD, price: '450', avgPrepMinutes: 20, isVeg: false, ...extra });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_gm', 'user_chef', 'user_waiter', 'user_hk'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: '2026-12-07' }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const s = { orgId: ORG, propertyId: p!.id };
      await tx.insert(propertyMember).values([
        { ...s, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
        { ...s, userId: 'user_chef', role: 'kitchen_staff', grantedBy: 'x' },
        { ...s, userId: 'user_waiter', role: 'waiter', grantedBy: 'x' },
        { ...s, userId: 'user_hk', role: 'hk_attendant', grantedBy: 'x' },
      ]);
      await seedAccounting(tx, s);
      for (const code of await tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode)) {
        ids[code.code] = code.id;
      }
    });
    as('user_gm');
    ids.mains = (await call(createMenuCategory, { name: 'Mains', nameNe: 'मुख्य परिकार', sort: 1 })).data.id;
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('adds items in minor units under a food-and-beverage code, and lists the menu', async () => {
    const drinks = (await call(createMenuCategory, { name: 'Drinks', sort: 2 })).data.id;

    expect(await call(createMenuItem, item({ code: 'momo-c', nameNe: 'कुखुराको मःम', description: 'Ten pieces, tomato achar' }))).toMatchObject({ ok: true });
    expect(await call(createMenuItem, { ...item(), categoryId: drinks, name: 'Masala tea', chargeCodeId: ids.BEV, price: '120.50', avgPrepMinutes: 5, isVeg: true })).toMatchObject({ ok: true });

    const { categories, items, chargeCodes } = await getMenuSetup({ orgId: ORG, propertyId: ids.pokhara } as never);

    expect(categories.map(c => [c.name, c.nameNe])).toEqual([['Mains', 'मुख्य परिकार'], ['Drinks', null]]);
    expect(items.map(i => [i.name, i.code, i.priceMinor, i.isVeg, i.isAvailable])).toEqual([
      ['Chicken momo', 'MOMO-C', '45000', false, true],
      ['Masala tea', null, '12050', true, true],
    ]);
    expect(chargeCodes.map(c => c.code)).toEqual(['BEV', 'FOOD', 'MINIBAR']);

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'menu_item.created'));

    expect(entry).toMatchObject({ actorUserId: 'user_gm', entityType: 'menu_item', after: expect.objectContaining({ price: '450', currency: 'NPR' }) });
  });

  it('refuses a non-food charge code, extra decimals, a taken code or name, and a switched-off category', async () => {
    expect(await call(createMenuItem, item({ chargeCodeId: ids.ROOM }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { chargeCodeId: ['not_fnb'] } } });
    expect(await call(createMenuItem, item({ price: '450.555' }))).toMatchObject({ ok: false, error: { fieldErrors: { price: ['decimals'] } } });
    expect(await call(createMenuItem, item({ price: '0' }))).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR' } });

    await call(createMenuItem, item({ code: 'MOMO' }));

    expect(await call(createMenuItem, item({ code: 'momo', name: 'Veg momo' }))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { code: ['taken'] } } });
    expect(await call(createMenuCategory, { name: 'mains' })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { name: ['taken'] } } });

    const desserts = (await call(createMenuCategory, { name: 'Desserts' })).data.id;
    await call(setMenuCategoryActive, { id: desserts, active: false });

    expect(await call(createMenuItem, item({ categoryId: desserts }))).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { categoryId: ['inactive'] } } });
  });

  it('edits an item and logs the price change as decimals', async () => {
    const { id } = (await call(createMenuItem, item())).data;

    expect(await call(updateMenuItem, { ...item({ price: '475', avgPrepMinutes: 25 }), id })).toMatchObject({ ok: true });
    expect(await call(updateMenuCategory, { id: ids.mains, name: 'Main courses', sort: 1 })).toMatchObject({ ok: true });

    const [entry] = await db().select().from(auditLog).where(eq(auditLog.action, 'menu_item.updated'));

    expect(entry).toMatchObject({ before: { price: '450.00', avgPrepMinutes: 20 }, after: { price: '475.00', avgPrepMinutes: 25 } });
  });

  it('keeps a category on while it has active items, and an item off the sold-out switch once deactivated', async () => {
    const { id } = (await call(createMenuItem, item())).data;

    expect(await call(setMenuCategoryActive, { id: ids.mains, active: false })).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { id: ['has_items'] } } });

    await call(setMenuItemActive, { id, active: false });

    expect(await call(setMenuItemAvailability, { id, available: false })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    expect(await call(setMenuCategoryActive, { id: ids.mains, active: false })).toMatchObject({ ok: true });
    expect(await call(setMenuItemActive, { id, active: true })).toMatchObject({ ok: false, error: { fieldErrors: { categoryId: ['inactive'] } } });
  });

  it('lets the kitchen mark items sold out but not change the menu; others neither', async () => {
    const { id } = (await call(createMenuItem, item())).data;

    as('user_chef');

    expect(await call(setMenuItemAvailability, { id, available: false })).toMatchObject({ ok: true, data: { available: false } });
    expect(await call(updateMenuItem, { ...item({ price: '1' }), id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call(createMenuCategory, { name: 'Specials' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_waiter');

    expect(await call(setMenuItemAvailability, { id, available: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_hk');

    expect(await call(setMenuItemAvailability, { id, available: true })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const [row] = await db().select({ isAvailable: menuItem.isAvailable }).from(menuItem).where(and(eq(menuItem.id, id)));

    expect(row!.isAvailable).toBe(false);
    expect(await db().select().from(auditLog).where(eq(auditLog.action, 'menu_item.sold_out'))).toEqual([expect.objectContaining({ actorUserId: 'user_chef' })]);
  });
});
