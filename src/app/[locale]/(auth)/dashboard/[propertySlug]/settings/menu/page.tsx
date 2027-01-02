import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import {
  createMenuCategory,
  createMenuItem,
  setMenuCategoryActive,
  setMenuItemActive,
  setMenuItemAvailability,
  updateMenuCategory,
  updateMenuItem,
} from '@/features/restaurant/actions';
import { MenuManager } from '@/features/restaurant/components/MenuWorkspace';
import { getMenuSetup } from '@/features/restaurant/queries';
import { getDishCosts } from '@/features/stores/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type MenuPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: MenuPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'MenuPage' });

  return { title: t('title_bar') };
}

/** The property's menu (Unit 5.2, FR-20.2). menu.read to see, menu.manage to edit, menu.availability for sold out. */
export default async function MenuPage(props: MenuPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'MenuPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'menu.read')) {
    notFound();
  }
  const canEdit = can(ctx, 'menu.manage');
  const setup = await getMenuSetup(ctx);
  // Food cost by recipe (Unit 15.5): for whoever writes recipes or reads the stores
  const costs = canEdit || can(ctx, 'stores.read') ? await getDishCosts(ctx) : null;

  return (
    <>
      <PageHeader
        help={<PageGuide page="menu" />}
        title={t('title_bar')}
        description={canEdit ? t('title_bar_description') : can(ctx, 'menu.availability') ? t('availability_description') : t('read_only_description')}
      />
      <MenuManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        currency={ctx.currency}
        {...setup}
        actions={canEdit
          ? { createCategory: createMenuCategory, updateCategory: updateMenuCategory, setCategoryActive: setMenuCategoryActive, createItem: createMenuItem, updateItem: updateMenuItem, setItemActive: setMenuItemActive }
          : undefined}
        setAvailability={can(ctx, 'menu.availability') ? setMenuItemAvailability : undefined}
        foodCost={costs ? { costs, recipesHref: `/dashboard/${ctx.propertySlug}/stores/recipes` } : undefined}
      />
    </>
  );
}
