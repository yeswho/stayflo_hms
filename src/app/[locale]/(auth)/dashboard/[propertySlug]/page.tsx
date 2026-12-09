import { getTranslations, setRequestLocale } from 'next-intl/server';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { checkIn, checkOut, requestIdScanUpload } from '@/features/frontdesk/actions';
import { FrontDeskBoard } from '@/features/frontdesk/components/FrontDeskBoard';
import { getFrontDeskBoard } from '@/features/frontdesk/queries';
import { autoAssignRooms, lookupStayRooms } from '@/features/reservations/actions';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';

/**
 * The property home (Unit 2.8, FR-8.1): the front desk's day for the business date. Staff who can't read
 * reservations see only the property's facts.
 */
export default async function PropertyOverviewPage(props: {
  params: Promise<{ locale: string; propertySlug: string }>;
}) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'PropertyOverviewPage' });
  const ctx = await requireTenantPage(propertySlug);
  const board = can(ctx, 'reservation.read') ? await getFrontDeskBoard(ctx) : null;

  return (
    <>
      <TitleBar title={ctx.propertyName} description={t('description')} />
      {board && (
        <FrontDeskBoard
          board={board}
          property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
          businessDate={ctx.businessDate}
          calendar={ctx.fiscalCalendar}
          can={{
            checkIn: can(ctx, 'frontdesk.checkin'),
            checkOut: can(ctx, 'frontdesk.checkout'),
            assign: can(ctx, 'room.assign'),
            overrideRoom: can(ctx, 'hk.update_status'),
            pii: can(ctx, 'guest.pii.read'),
            settleWithBalance: can(ctx, 'folio.settle_with_balance'),
          }}
          actions={{ checkIn, checkOut, autoAssign: autoAssignRooms, lookupRooms: lookupStayRooms }}
          requestUpload={storageConfigured() ? requestIdScanUpload : null}
        />
      )}
    </>
  );
}
