import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { createRoomBlock, removeRoomBlock } from '@/features/reservations/actions';
import { RoomBlocks } from '@/features/reservations/components/RoomBlocks';
import { getBlockableRooms, getRoomBlocks } from '@/features/reservations/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RoomBlocksPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ room?: string | string[] }>;
};

export async function generateMetadata(props: RoomBlocksPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RoomBlocks' });

  return { title: t('title_bar') };
}

/** Out-of-order and out-of-service blocks (Unit 2.4, FR-3.3). Needs room.block. */
export default async function RoomBlocksPage(props: RoomBlocksPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'RoomBlocks' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'room.block')) {
    notFound();
  }
  const [blocks, rooms] = await Promise.all([getRoomBlocks(ctx), getBlockableRooms(ctx)]);
  const { room } = await props.searchParams;

  return (
    <>
      <TitleBar title={t('title_bar')} description={t('title_bar_description')} />
      <RoomBlocks
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        blocks={blocks}
        rooms={rooms}
        businessDate={ctx.businessDate}
        createBlock={createRoomBlock}
        removeBlock={removeRoomBlock}
        initialRoomId={typeof room === 'string' ? room : undefined}
      />
    </>
  );
}
