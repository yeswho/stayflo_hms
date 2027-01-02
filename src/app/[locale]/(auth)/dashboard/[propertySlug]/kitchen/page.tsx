import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { moveEventMeal } from '@/features/events/actions';
import { getCateringBoard } from '@/features/events/queries';
import { cancelKitchenOrder, markKitchenOrderReady, startKitchenOrder } from '@/features/restaurant/actions';
import { CateringBoard } from '@/features/restaurant/components/CateringBoard';
import { KitchenBoard } from '@/features/restaurant/components/KitchenBoard';
import { KitchenSides } from '@/features/restaurant/components/KitchenSides';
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
 * The kitchen display (Units 5.6, 14.4; FR-20.5, FR-27.4): every open room-service ticket in three lanes,
 * and on the catering side the business date's meals of confirmed events. Anyone with kot.read sees it;
 * kot.prepare moves tickets and meals on and kot.cancel cancels tickets.
 */
export default async function KitchenPage(props: KitchenPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'KitchenPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'kot.read')) {
    notFound();
  }
  const [board, catering] = await Promise.all([getKitchenBoard(ctx), getCateringBoard(ctx)]);
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };

  return (
    <>
      <PageHeader help={<PageGuide page="kitchen" />} title={t('title_bar')} description={t('title_bar_description')} />
      <KitchenSides
        waiting={{ room_service: board.tickets.length, catering: catering.tickets.filter(m => m.status !== 'served').length }}
        roomService={(
          <KitchenBoard
            property={property}
            board={board}
            can={{ prepare: can(ctx, 'kot.prepare'), cancel: can(ctx, 'kot.cancel') }}
            actions={{ start: startKitchenOrder, ready: markKitchenOrderReady, cancel: cancelKitchenOrder }}
          />
        )}
        catering={<CateringBoard property={property} board={{ now: board.now, meals: catering.tickets }} canPrepare={can(ctx, 'kot.prepare')} move={moveEventMeal} />}
      />
    </>
  );
}
