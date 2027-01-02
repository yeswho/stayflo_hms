import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { rotateRoomQr } from '@/features/restaurant/actions';
import { RoomQrManager } from '@/features/restaurant/components/RoomQrSheet';
import { getRoomQrSheet } from '@/features/restaurant/queries';
import { loadKeyring } from '@/libs/KeyringEnv';
import { publicOrigin } from '@/server/origin';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RoomQrPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: RoomQrPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RoomQrPage' });

  return { title: t('title_bar') };
}

/** Room QR codes (Unit 5.3, FR-20.3): view, print and replace each room's code. room_qr.manage only. */
export default async function RoomQrPage(props: RoomQrPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'RoomQrPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'room_qr.manage')) {
    notFound();
  }
  const rooms = await getRoomQrSheet(ctx);
  const [en, ne] = await Promise.all([
    getTranslations({ locale: 'en', namespace: 'RoomQrPage' }),
    getTranslations({ locale: 'ne', namespace: 'RoomQrPage' }),
  ]);

  return (
    <>
      <div className="print:hidden">
        <PageHeader help={<PageGuide page="roomQr" />} title={t('title_bar')} description={t('title_bar_description')} />
      </div>
      <RoomQrManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        propertyName={ctx.propertyName}
        rooms={rooms}
        // The address this page was opened on (an ngrok tunnel in development), or NEXT_PUBLIC_APP_URL when set
        menuUrlBase={`${await publicOrigin()}/r/`}
        // Guest sessions are signed with a key derived from ENCRYPTION_KEY: without it no guest can order
        orderingOff={loadKeyring() === null}
        scanLine={{ en: en('scan_line'), ne: ne('scan_line') }}
        rotate={rotateRoomQr}
      />
    </>
  );
}
