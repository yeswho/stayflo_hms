import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { setOverbookAllowance } from '@/features/inventory/actions';
import { InventoryManager } from '@/features/inventory/components/InventoryManager';
import { getInventoryGrid, gridStart, latestGridStart } from '@/features/inventory/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type InventoryPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
};

export async function generateMetadata(props: InventoryPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'InventoryPage' });

  return { title: t('title_bar') };
}

/** Rooms left per room type and night, and overbooking (Unit 1.2). Read: rates.read; edit: rates.manage. */
export default async function InventoryPage(props: InventoryPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'InventoryPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'rates.read')) {
    notFound();
  }
  const { from } = await props.searchParams;
  const start = gridStart(typeof from === 'string' ? from : undefined, ctx.businessDate);
  const grid = await getInventoryGrid(ctx, start);
  const canEdit = can(ctx, 'rates.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="inventory" />} title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <InventoryManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        grid={grid}
        businessDate={ctx.businessDate}
        calendar={ctx.fiscalCalendar}
        latestStart={latestGridStart(ctx.businessDate)}
        setOverbookAllowance={canEdit ? setOverbookAllowance : undefined}
      />
    </>
  );
}
