import type { TenantContext } from '@/server/tenant';
import { and, asc, eq } from 'drizzle-orm';
import { chargeCode } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { menuCategory, menuItem } from './schema';
import 'server-only';

// Menu settings reads (Unit 5.2). Prices go to the page as minor units in strings: bigint doesn't cross
// the server/client boundary, and the page formats them.

export type MenuCategoryView = { id: string; name: string; nameNe: string | null; sort: number; isActive: boolean };
export type MenuItemView = {
  id: string;
  categoryId: string;
  code: string | null;
  name: string;
  nameNe: string | null;
  description: string;
  descriptionNe: string | null;
  chargeCodeId: string;
  priceMinor: string;
  avgPrepMinutes: number;
  isVeg: boolean;
  isAvailable: boolean;
  isActive: boolean;
  sort: number;
};
/** Food and beverage charge codes a menu item can bill under (inactive ones only label existing items). */
export type MenuChargeCodeView = { id: string; code: string; name: string; isActive: boolean };
export type MenuSetup = { categories: MenuCategoryView[]; items: MenuItemView[]; chargeCodes: MenuChargeCodeView[] };

export function getMenuSetup(ctx: TenantContext): Promise<MenuSetup> {
  return withTenant(ctx, async (tx) => {
    const categories = await tx
      .select({ id: menuCategory.id, name: menuCategory.name, nameNe: menuCategory.nameNe, sort: menuCategory.sort, isActive: menuCategory.isActive })
      .from(menuCategory)
      .where(and(eq(menuCategory.orgId, ctx.orgId), eq(menuCategory.propertyId, ctx.propertyId)))
      .orderBy(asc(menuCategory.sort), asc(menuCategory.name));
    const items = await tx
      .select({
        id: menuItem.id,
        categoryId: menuItem.categoryId,
        code: menuItem.code,
        name: menuItem.name,
        nameNe: menuItem.nameNe,
        description: menuItem.description,
        descriptionNe: menuItem.descriptionNe,
        chargeCodeId: menuItem.chargeCodeId,
        priceMinor: menuItem.priceMinor,
        avgPrepMinutes: menuItem.avgPrepMinutes,
        isVeg: menuItem.isVeg,
        isAvailable: menuItem.isAvailable,
        isActive: menuItem.isActive,
        sort: menuItem.sort,
      })
      .from(menuItem)
      .where(and(eq(menuItem.orgId, ctx.orgId), eq(menuItem.propertyId, ctx.propertyId)))
      .orderBy(asc(menuItem.sort), asc(menuItem.name));
    const chargeCodes = await tx
      .select({ id: chargeCode.id, code: chargeCode.code, name: chargeCode.name, isActive: chargeCode.isActive })
      .from(chargeCode)
      .where(and(eq(chargeCode.orgId, ctx.orgId), eq(chargeCode.propertyId, ctx.propertyId), eq(chargeCode.category, 'fnb')))
      .orderBy(asc(chargeCode.code));
    return { categories, items: items.map(item => ({ ...item, priceMinor: String(item.priceMinor) })), chargeCodes };
  });
}
