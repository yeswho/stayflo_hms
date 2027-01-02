import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { issueStock, receiveOpeningStock, returnStock, saveStockItem, saveStore, transferStock, wasteStock } from '@/features/stores/actions';
import { Stores } from '@/features/stores/components/Stores';
import { StoresHelp } from '@/features/stores/components/StoresHelp';
import { getStores } from '@/features/stores/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type StoresPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ item?: string }>;
};

export async function generateMetadata(props: StoresPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Stores' });

  return { title: t('title') };
}

/**
 * Operations → Stores (Unit 15.4, FR-28.4): stores.read to see stock; stores.manage for stores, items and
 * opening stock; stores.issue for issues, returns, transfers and waste; stores.count for the count screen.
 */
export default async function StoresPage(props: StoresPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Stores' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'stores.read')) {
    notFound();
  }
  const { item } = await props.searchParams;
  const manage = can(ctx, 'stores.manage');
  const issuer = can(ctx, 'stores.issue');

  return (
    <>
      <PageHeader title={t('title')} description={t('title_description')} help={<StoresHelp />} />
      <Stores
        view={await getStores(ctx, { itemId: item ?? null })}
        currency={ctx.currency}
        base={`/dashboard/${ctx.propertySlug}/stores`}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        saveStore={manage ? saveStore : null}
        saveItem={manage ? saveStockItem : null}
        opening={manage ? receiveOpeningStock : null}
        issue={issuer ? issueStock : null}
        transfer={issuer ? transferStock : null}
        waste={issuer ? wasteStock : null}
        return={issuer ? returnStock : null}
        canCount={can(ctx, 'stores.count')}
        canRequests={issuer || can(ctx, 'stores.request')}
      />
    </>
  );
}
