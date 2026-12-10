import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { cancelKitchenOrder, markKitchenOrderReady, startKitchenOrder } from '@/features/restaurant/actions';
import { KitchenBoard } from '@/features/restaurant/components/KitchenBoard';
import { getKitchenBoard } from '@/features/restaurant/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type KitchenPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: KitchenPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'KitchenPage' });
  return { title: t('title_bar') };
}

/**
 * The kitchen display (Unit 5.6, FR-20.5): every open room-service ticket in three lanes. Anyone with
 * kot.read sees it; kot.prepare moves tickets on and kot.cancel cancels them.
 */
export default async function KitchenPage(props: KitchenPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'KitchenPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'kot.read')) {
    notFound();
  }
  const board = await getKitchenBoard(ctx);

  return (
    <>
      <TitleBar title={t('title_bar')} description={t('title_bar_description')} />
      <KitchenBoard
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        board={board}
        can={{ prepare: can(ctx, 'kot.prepare'), cancel: can(ctx, 'kot.cancel') }}
        actions={{ start: startKitchenOrder, ready: markKitchenOrderReady, cancel: cancelKitchenOrder }}
      />
    </>
  );
}
