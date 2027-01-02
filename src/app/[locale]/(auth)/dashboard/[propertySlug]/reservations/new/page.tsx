import type { Metadata } from 'next';
import type { AvailabilityQuery } from '@/features/rates/components/AvailabilityPanel';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { createGuest, lookupGuests, openGuestIdScan, requestGuestIdScanUpload, revealGuestPii } from '@/features/guests/actions';
import { horizonEnd } from '@/features/inventory';
import { lookupAvailability } from '@/features/rates/actions';
import { AvailabilitySearchInput } from '@/features/rates/model';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { createReservation, lookupGuestVehicles } from '@/features/reservations/actions';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';
import { addDays } from '@/utils/BusinessDate';
import { BookingWorkspace } from './BookingWorkspace';

type NewBookingPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Partial<Record<keyof AvailabilityQuery, string | string[]>>>;
};

export async function generateMetadata(props: NewBookingPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Booking' });

  return { title: t('title_bar') };
}

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);

/** New booking (Unit 2.2, FR-6.1): search, choose, pick the guest, book. Needs reservation.create. */
export default async function NewBookingPage(props: NewBookingPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Booking' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reservation.create')) {
    notFound();
  }
  const params = await props.searchParams;
  const query: AvailabilityQuery = {
    arrival: one(params.arrival) ?? ctx.businessDate,
    departure: one(params.departure) ?? addDays(one(params.arrival) ?? ctx.businessDate, 1),
    adults: one(params.adults) ?? '2',
    children: one(params.children) ?? '0',
  };
  const parsed = AvailabilitySearchInput.safeParse(query);
  const result = parsed.success ? await searchAvailability(ctx, parsed.data) : null;

  return (
    <>
      <PageHeader help={<PageGuide page="newBooking" />} title={t('title_bar')} description={t('title_bar_description')} />
      <BookingWorkspace
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        country={ctx.country}
        initialQuery={query}
        initialResult={result}
        businessDate={ctx.businessDate}
        horizonEnd={horizonEnd(ctx.businessDate)}
        calendar={ctx.fiscalCalendar}
        currency={ctx.currency}
        canOverride={can(ctx, 'reservation.override_rate')}
        canCreateGuest={can(ctx, 'guest.manage')}
        canSeePii={can(ctx, 'guest.pii.read')}
        lookupAvailability={lookupAvailability}
        lookupGuests={lookupGuests}
        createGuest={createGuest}
        revealGuestPii={revealGuestPii}
        guestIdScans={{ upload: (await storageConfigured()) ? requestGuestIdScanUpload : null, open: openGuestIdScan }}
        createReservation={createReservation}
        lookupVehicles={can(ctx, 'reservation.create') ? lookupGuestVehicles : undefined}
      />
    </>
  );
}
