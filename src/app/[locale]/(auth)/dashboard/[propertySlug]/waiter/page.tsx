import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { deliverKitchenOrder } from '@/features/restaurant/actions';
import { WaiterList } from '@/features/restaurant/components/WaiterList';
import { getKitchenBoard } from '@/features/restaurant/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type WaiterPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: WaiterPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'WaiterPage' });
  return { title: t('title_bar') };
}

/**
 * The waiter's screen (Unit 5.7, FR-20.6): orders ready for pickup, longest waiting first. kot.read to see
 * it; kot.deliver to hand an order over, which bills the stay's folio.
 */
export default async function WaiterPage(props: WaiterPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'WaiterPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'kot.read')) {
    notFound();
  }
  const board = await getKitchenBoard(ctx);
  const ready = board.tickets
    .filter(ticket => ticket.status === 'ready')
    .sort((a, b) => (a.readyAt ?? a.placedAt).localeCompare(b.readyAt ?? b.placedAt));

  return (
    <>
      <PageHeader help={<PageGuide page="waiter" />} title={t('title_bar')} description={t('title_bar_description')} />
      <WaiterList
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        board={{ now: board.now, tickets: ready }}
        canDeliver={can(ctx, 'kot.deliver')}
        deliver={deliverKitchenOrder}
      />
    </>
  );
}
