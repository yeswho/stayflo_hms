import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { countStock } from '@/features/stores/actions';
import { StockCount } from '@/features/stores/components/StockCount';
import { getCountSheet } from '@/features/stores/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type CountPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ store?: string }>;
};

export async function generateMetadata(props: CountPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Stores' });

  return { title: t('count_title') };
}

/** Stores → Count (Unit 15.4, FR-28.4): one store's count, with stores.count. */
export default async function StockCountPage(props: CountPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Stores' });
  const ctx = await requireTenantPage(propertySlug);
  const { store } = await props.searchParams;
  if (!can(ctx, 'stores.count') || !store || !/^[0-9a-f-]{36}$/i.test(store)) {
    notFound();
  }
  const sheet = await getCountSheet(ctx, store);
  if (!sheet) {
    notFound();
  }

  return (
    <>
      <PageHeader title={t('count_page_title', { store: sheet.store.name })} description={t('count_page_description')} />
      <StockCount
        sheet={sheet}
        base={`/dashboard/${ctx.propertySlug}/stores`}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        count={countStock}
      />
    </>
  );
}
