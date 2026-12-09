import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { assignRoom, cancelReservation, markNoShow, modifyReservation, previewModification, unassignRoom } from '@/features/reservations/actions';
import { ReservationActions } from '@/features/reservations/components/ReservationActions';
import { ReservationView } from '@/features/reservations/components/ReservationView';
import { getBookingChoices, getReservation, getRoomChoices } from '@/features/reservations/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type ReservationPageProps = {
  params: Promise<{ locale: string; propertySlug: string; reservationId: string }>;
};

export async function generateMetadata(props: ReservationPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Reservation' });

  return { title: t('title_bar') };
}

/** One reservation (Unit 2.2) with modify, cancel and no-show (Unit 2.3). Needs reservation.read on the property. */
export default async function ReservationPage(props: ReservationPageProps) {
  const { locale, propertySlug, reservationId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Reservation' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reservation.read') || !z.uuid().safeParse(reservationId).success) {
    notFound();
  }
  const reservation = await getReservation(ctx, reservationId);
  if (!reservation) {
    notFound();
  }
  // The first night whose room can still change; none once the stay is over or not active
  const roomFrom = (reservation.status === 'confirmed' || reservation.status === 'checked_in')
    ? (reservation.arrival > ctx.businessDate ? reservation.arrival : ctx.businessDate)
    : null;
  const roomFromInStay = roomFrom && roomFrom < reservation.departure ? roomFrom : null;

  return (
    <>
      <TitleBar
        title={<span className="num">{reservation.confirmationNo}</span>}
        description={t('title_bar_description', { guest: `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim() })}
      />
      <ReservationActions
        reservation={reservation}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        businessDate={ctx.businessDate}
        choices={reservation.status === 'confirmed' && can(ctx, 'reservation.modify') ? await getBookingChoices(ctx) : { roomTypes: [], ratePlans: [] }}
        can={{
          modify: can(ctx, 'reservation.modify'),
          cancel: can(ctx, 'reservation.cancel'),
          noShow: can(ctx, 'reservation.no_show'),
          override: can(ctx, 'reservation.override_rate'),
        }}
        actions={{ modify: modifyReservation, cancel: cancelReservation, noShow: markNoShow, preview: previewModification }}
        rooms={roomFromInStay && can(ctx, 'room.assign')
          ? { choices: await getRoomChoices(ctx, reservation, roomFromInStay), from: roomFromInStay, assign: assignRoom, unassign: unassignRoom }
          : undefined}
      />
      <ReservationView reservation={reservation} calendar={ctx.fiscalCalendar} />
    </>
  );
}
