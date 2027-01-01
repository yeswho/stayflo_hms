import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { saveRecipe } from '@/features/stores/actions';
import { Recipes } from '@/features/stores/components/Recipes';
import { getRecipes } from '@/features/stores/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RecipesPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ item?: string }>;
};

export async function generateMetadata(props: RecipesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Recipes' });

  return { title: t('title') };
}

/** Stores → Recipes and food cost (Unit 15.5, FR-28.5): menu.manage to edit recipes; stores.read to see them. */
export default async function RecipesPage(props: RecipesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Recipes' });
  const ctx = await requireTenantPage(propertySlug);
  const editor = can(ctx, 'menu.manage');
  if (!editor && !can(ctx, 'stores.read')) {
    notFound();
  }
  const { item } = await props.searchParams;

  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <Recipes
        view={await getRecipes(ctx, { menuItemId: item ?? null })}
        currency={ctx.currency}
        base={`/dashboard/${ctx.propertySlug}/stores/recipes`}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        save={editor ? saveRecipe : null}
      />
    </>
  );
}
