import type { Metadata } from 'next';
import type { AvailabilityQuery } from '@/features/rates/components/AvailabilityPanel';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { requestIdScanUpload, walkIn } from '@/features/frontdesk/actions';
import { createGuest, listGuestIdScans, lookupGuests, openGuestIdScan, requestGuestIdScanUpload, revealGuestPii } from '@/features/guests/actions';
import { horizonEnd } from '@/features/inventory';
import { lookupAvailability } from '@/features/rates/actions';
import { AvailabilitySearchInput } from '@/features/rates/model';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { createReservation, lookupGuestVehicles, lookupWalkInRooms } from '@/features/reservations/actions';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';
import { addDays } from '@/utils/BusinessDate';
import { BookingWorkspace } from '../reservations/new/BookingWorkspace';

type WalkInPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Partial<Record<keyof AvailabilityQuery, string | string[]>>>;
};

export async function generateMetadata(props: WalkInPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'WalkIn' });

  return { title: t('title_bar') };
}

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);

/**
 * Walk-in (Unit 2.7, FR-8.3): the booking page with the stay fixed to start on the business date, ending
 * in check-in rather than a booking. Needs frontdesk.checkin, reservation.create and room.assign.
 */
export default async function WalkInPage(props: WalkInPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'WalkIn' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'frontdesk.checkin') || !can(ctx, 'reservation.create') || !can(ctx, 'room.assign')) {
    notFound();
  }
  const params = await props.searchParams;
  const departure = one(params.departure);
  const query: AvailabilityQuery = {
    arrival: ctx.businessDate,
    departure: departure && departure > ctx.businessDate ? departure : addDays(ctx.businessDate, 1),
    adults: one(params.adults) ?? '1',
    children: one(params.children) ?? '0',
  };
  const parsed = AvailabilitySearchInput.safeParse(query);
  const result = parsed.success ? await searchAvailability(ctx, parsed.data) : null;

  return (
    <>
      <PageHeader help={<PageGuide page="walkIn" />} title={t('title_bar')} description={t('title_bar_description')} />
      <BookingWorkspace
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        country={ctx.country}
        initialQuery={query}
        initialResult={result}
        businessDate={ctx.businessDate}
        horizonEnd={horizonEnd(ctx.businessDate)}
        calendar={ctx.fiscalCalendar}
        currency={ctx.currency}
        canOverride={false}
        canCreateGuest={can(ctx, 'guest.manage')}
        canSeePii={can(ctx, 'guest.pii.read')}
        lookupAvailability={lookupAvailability}
        lookupGuests={lookupGuests}
        createGuest={createGuest}
        revealGuestPii={revealGuestPii}
        guestIdScans={{ upload: (await storageConfigured()) ? requestGuestIdScanUpload : null, open: openGuestIdScan }}
        createReservation={createReservation}
        lookupVehicles={can(ctx, 'reservation.create') ? lookupGuestVehicles : undefined}
        walkIn={{
          lookupRooms: lookupWalkInRooms,
          walkIn,
          requestUpload: (await storageConfigured()) ? requestIdScanUpload : null,
          savedScans: can(ctx, 'guest.pii.read') ? { list: listGuestIdScans, open: openGuestIdScan } : null,
          can: { overrideRoom: can(ctx, 'hk.update_status'), pii: can(ctx, 'guest.pii.read') },
        }}
      />
    </>
  );
}
