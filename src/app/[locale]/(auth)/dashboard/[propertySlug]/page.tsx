import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { ChannelAttentionBanner } from '@/features/channels/components/ChannelAttentionBanner';
import { getChannelAlerts, getChannelAttentionCount } from '@/features/channels/queries';
import { checkIn, checkOut, requestIdScanUpload } from '@/features/frontdesk/actions';
import { FrontDeskBoard } from '@/features/frontdesk/components/FrontDeskBoard';
import { getFrontDeskBoard } from '@/features/frontdesk/queries';
import { listGuestIdScans, openGuestIdScan } from '@/features/guests/actions';
import { SetupBanner } from '@/features/onboarding/components/SetupBanner';
import { pendingSetupStep } from '@/features/onboarding/queries';
import { autoAssignRooms, lookupStayRooms } from '@/features/reservations/actions';
import { placeKitchenOrder } from '@/features/restaurant/actions';
import { RoomServiceButton, RoomServiceProvider } from '@/features/restaurant/components/RoomService';
import { getOrderMenu } from '@/features/restaurant/queries';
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
  // Unfinished setup (Unit 7.2): only those who can finish it see the way back in
  const setupStep = can(ctx, 'property.settings.manage') ? await pendingSetupStep(ctx) : null;
  const board = can(ctx, 'reservation.read') ? await getFrontDeskBoard(ctx) : null;
  // OTA bookings that couldn't be booked by themselves (Unit 9.4)
  const waitingOta = board ? await getChannelAttentionCount(ctx) : 0;
  // Channel alerts for those who manage channels (Unit 9.5): failing over 15 minutes, waiting over 30
  const channelAlerts = can(ctx, 'channel.manage') ? await getChannelAlerts(ctx) : null;
  // Room service from the in-house rows (Unit 5.4): guests checked in, including those leaving today
  const ordering = board && can(ctx, 'kot.order')
    ? [...board.inHouse, ...board.departures].filter(s => s.status === 'checked_in' && s.room)
    : [];
  const tools = Object.fromEntries(ordering.map(s => [s.id, <RoomServiceButton key={s.id} variant="ghost" stay={{ reservationId: s.id, roomNumber: s.room!.number, guestName: s.guest.name }} />]));

  return (
    <>
      <PageHeader help={<PageGuide page="frontDesk" />} title={t('title')} description={t('description')} />
      {setupStep && <SetupBanner propertySlug={ctx.propertySlug} next={setupStep} />}
      <ChannelAttentionBanner propertySlug={ctx.propertySlug} timezone={ctx.timezone} count={waitingOta} alerts={channelAlerts} />
      {board && (
        <RoomServiceProvider property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }} currency={ctx.currency} menu={ordering.length > 0 ? await getOrderMenu(ctx) : { categories: [], items: [] }} place={placeKitchenOrder}>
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
            requestUpload={(await storageConfigured()) ? requestIdScanUpload : null}
            savedScans={can(ctx, 'guest.pii.read') ? { list: listGuestIdScans, open: openGuestIdScan } : null}
            tools={tools}
            links={{
              newBooking: can(ctx, 'reservation.create') ? `/dashboard/${ctx.propertySlug}/reservations/new` : undefined,
              walkIn: can(ctx, 'frontdesk.checkin') && can(ctx, 'reservation.create') && can(ctx, 'room.assign') ? `/dashboard/${ctx.propertySlug}/walk-in` : undefined,
            }}
          />
        </RoomServiceProvider>
      )}
    </>
  );
}
