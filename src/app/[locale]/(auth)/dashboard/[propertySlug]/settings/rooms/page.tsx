import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import {
  bulkAddRooms,
  createRoom,
  createRoomType,
  setRoomActive,
  setRoomTypeActive,
  updateRoom,
  updateRoomType,
} from '@/features/inventory/actions';
import { RoomsManager } from '@/features/inventory/components/RoomsManager';
import { getRoomSetup } from '@/features/inventory/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RoomsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
};

export async function generateMetadata(props: RoomsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RoomsPage' });

  return { title: t('title_bar') };
}

/** Room types and rooms (Unit 1.1). Everyone at the property can read them; GMs and org admins edit. */
export default async function RoomsPage(props: RoomsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'RoomsPage' });
  const ctx = await requireTenantPage(propertySlug);
  const { types, rooms } = await getRoomSetup(ctx);
  const canEdit = can(ctx, 'inventory.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="rooms" />} title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <RoomsManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        types={types}
        rooms={rooms}
        actions={canEdit
          ? { createRoomType, updateRoomType, setRoomTypeActive, createRoom, bulkAddRooms, updateRoom, setRoomActive }
          : undefined}
      />
    </>
  );
}
