import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { bookChannelBookingAs, overbookChannelBooking, rejectChannelBooking, retryChannelBooking, revealChannelGuest } from '@/features/channels/actions';
import { ChannelBookings } from '@/features/channels/components/ChannelBookings';
import { getChannelBookingQueue } from '@/features/channels/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type ChannelBookingsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: ChannelBookingsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'ChannelBookings' });

  return { title: t('title') };
}

/** OTA bookings that need attention, and the latest that went through (Unit 9.4, FR-21.5): reservation.read. */
export default async function ChannelBookingsPage(props: ChannelBookingsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'ChannelBookings' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reservation.read')) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="otaBookings" />} title={t('title')} description={t('description')} />
      <ChannelBookings
        queue={await getChannelBookingQueue(ctx)}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        timezone={ctx.timezone}
        calendar={ctx.fiscalCalendar}
        can={{
          resolve: can(ctx, 'reservation.create'),
          overbook: can(ctx, 'reservation.overbook'),
          decline: can(ctx, 'reservation.cancel'),
          contact: can(ctx, 'guest.pii.read'),
          settings: can(ctx, 'channel.manage'),
        }}
        actions={{ retry: retryChannelBooking, bookAs: bookChannelBookingAs, overbook: overbookChannelBooking, decline: rejectChannelBooking, reveal: revealChannelGuest }}
      />
    </>
  );
}
