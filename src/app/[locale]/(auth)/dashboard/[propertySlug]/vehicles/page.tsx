import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { VehiclesSheet } from '@/features/frontdesk/components/VehiclesSheet';
import { getFrontDeskBoard } from '@/features/frontdesk/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type VehiclesPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
};

export async function generateMetadata(props: VehiclesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Vehicles' });

  return { title: t('print_title') };
}

/**
 * The printable list of vehicles in the house (Unit 14.1, FR-26.1): guests checked in on the business
 * date, those due out today and not yet gone included. Needs reservation.read on the property.
 */
export default async function VehiclesPage(props: VehiclesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reservation.read')) {
    notFound();
  }
  const board = await getFrontDeskBoard(ctx);
  const inHouse = [...new Map([...board.inHouse, ...board.departures].filter(s => s.status === 'checked_in').map(s => [s.id, s])).values()];

  return <VehiclesSheet hotel={ctx.propertyName} businessDate={ctx.businessDate} calendar={ctx.fiscalCalendar} stays={inHouse} />;
}
