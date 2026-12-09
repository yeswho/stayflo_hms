import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { blockTicketRoom, createTicket, setTicketStatus, updateTicket } from '@/features/maintenance/actions';
import { MaintenanceDesk } from '@/features/maintenance/components/MaintenanceDesk';
import { getPropertyStaff, getTicketRooms, getTickets } from '@/features/maintenance/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type MaintenancePageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: MaintenancePageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Maintenance' });

  return { title: t('title_bar') };
}

/** Maintenance tickets (Unit 3.3, FR-9.4). Reporting needs maintenance.create; managing, maintenance.manage. */
export default async function MaintenancePage(props: MaintenancePageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Maintenance' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'maintenance.create') && !can(ctx, 'maintenance.manage')) {
    notFound();
  }
  const [tickets, rooms, staff] = [await getTickets(ctx), await getTicketRooms(ctx), await getPropertyStaff(ctx)];

  return (
    <>
      <TitleBar title={t('title_bar')} description={t('title_bar_description')} />
      <MaintenanceDesk
        tickets={tickets}
        rooms={rooms}
        staff={staff}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        businessDate={ctx.businessDate}
        can={{ manage: can(ctx, 'maintenance.manage'), block: can(ctx, 'room.block') }}
        actions={{ create: createTicket, update: updateTicket, setStatus: setTicketStatus, blockRoom: blockTicketRoom }}
      />
    </>
  );
}
