import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { ChannelOrigin } from '@/features/channels/components/ChannelOrigin';
import { getReservationChannel } from '@/features/channels/queries';
import { linkWindow, transferToCityLedger } from '@/features/city-ledger/actions';
import { WindowBilling } from '@/features/city-ledger/components/WindowBilling';
import { getBillingOptions } from '@/features/city-ledger/queries';
import { addRoutingRule, addWindow, postCharge, recordPayment, refundPayment, removeRoutingRule, reversePosting, transferPostings } from '@/features/folio/actions';
import { FolioPanel } from '@/features/folio/components/FolioPanel';
import { getFolios, getPostableCharges, getRoutingRules } from '@/features/folio/queries';
import { checkIn, checkOut, openIdScan, requestIdScanUpload, updateRegistration } from '@/features/frontdesk/actions';
import { FrontDeskActions } from '@/features/frontdesk/components/FrontDeskActions';
import { RegistrationPanel } from '@/features/frontdesk/components/RegistrationPanel';
import { getRegistration } from '@/features/frontdesk/queries';
import { listGuestIdScans, openGuestIdScan } from '@/features/guests/actions';
import { issueCreditNote, issueInvoice, printInvoice } from '@/features/invoicing/actions';
import { Invoices } from '@/features/invoicing/components/Invoices';
import { getFolioInvoices } from '@/features/invoicing/queries';
import { checkPaymentIntent, createPaymentIntent, refundViaGateway } from '@/features/payments/actions';
import { getCollectableGateways, getIntents } from '@/features/payments/queries';
import { assignRoom, cancelReservation, changeDeparture, markNoShow, modifyReservation, previewDeparture, previewModification, saveVehicles, unassignRoom } from '@/features/reservations/actions';
import { ReservationActions } from '@/features/reservations/components/ReservationActions';
import { ReservationView } from '@/features/reservations/components/ReservationView';
import { VehiclesPanel } from '@/features/reservations/components/VehiclesPanel';
import { getBookingChoices, getReservation, getRoomChoices } from '@/features/reservations/queries';
import { placeKitchenOrder } from '@/features/restaurant/actions';
import { RoomServicePanel, RoomServiceProvider } from '@/features/restaurant/components/RoomService';
import { getOrderMenu, getStayOrders } from '@/features/restaurant/queries';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';

type ReservationPageProps = {
  params: Promise<{ locale: string; propertySlug: string; reservationId: string }>;
};

export async function generateMetadata(props: ReservationPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Reservation' });

  return { title: t('title_bar') };
}

/**
 * One reservation (Unit 2.2) with modify, cancel and no-show (Unit 2.3), rooms (Unit 2.4), and check-in,
 * check-out, a new departure and the registration (Unit 2.7), its folio windows (Unit 4.2) and room service
 * (Unit 5.4). Needs
 * reservation.read on the property; the folio needs folio.read.
 */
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
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };
  const arrivingToday = reservation.status === 'confirmed' && reservation.arrival === ctx.businessDate && can(ctx, 'frontdesk.checkin');
  const canPost = can(ctx, 'folio.post');
  const canRoute = can(ctx, 'folio.routing');
  const windows = can(ctx, 'folio.read') ? await getFolios(ctx, { reservationId: reservation.id }) : [];
  // Room service (Unit 5.4): the stay's orders, and ordering while the guest is in house
  const currentRoom = reservation.rooms.find(r => r.start <= ctx.businessDate && ctx.businessDate < r.end) ?? reservation.rooms.at(-1);
  const roomService = can(ctx, 'kot.read') && reservation.status !== 'confirmed' ? await getStayOrders(ctx, reservation.id) : [];
  const canOrder = reservation.status === 'checked_in' && !!currentRoom && can(ctx, 'kot.order');
  const roomServiceStay = { reservationId: reservation.id, roomNumber: currentRoom?.number ?? '', guestName: `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim() };
  // The OTA booking behind it, if any (Unit 9.4)
  const channel = reservation.source === 'ota' ? await getReservationChannel(ctx, reservation.id) : null;
  const registration = reservation.status === 'checked_in' || reservation.status === 'checked_out' ? await getRegistration(ctx, reservation.id) : null;

  return (
    <>
      <PageHeader
        title={<span className="num">{reservation.confirmationNo}</span>}
        description={t('title_bar_description', { guest: `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim() })}
      />
      <FrontDeskActions
        stay={{
          id: reservation.id,
          version: reservation.version,
          confirmationNo: reservation.confirmationNo,
          status: reservation.status,
          arrival: reservation.arrival,
          departure: reservation.departure,
          guest: { id: reservation.guest.id, name: `${reservation.guest.firstName} ${reservation.guest.lastName}`.trim(), nationality: reservation.guest.nationality },
          vehicles: reservation.vehicles,
        }}
        property={property}
        businessDate={ctx.businessDate}
        calendar={ctx.fiscalCalendar}
        can={{
          checkIn: can(ctx, 'frontdesk.checkin'),
          checkOut: can(ctx, 'frontdesk.checkout'),
          overrideRoom: can(ctx, 'hk.update_status'),
          pii: can(ctx, 'guest.pii.read'),
          settleWithBalance: can(ctx, 'folio.settle_with_balance'),
        }}
        rooms={arrivingToday ? await getRoomChoices(ctx, reservation, reservation.arrival) : []}
        actions={{ checkIn, checkOut }}
        requestUpload={(await storageConfigured()) ? requestIdScanUpload : null}
        savedScans={can(ctx, 'guest.pii.read') ? { list: listGuestIdScans, open: openGuestIdScan } : null}
      />
      <ReservationActions
        reservation={reservation}
        property={property}
        businessDate={ctx.businessDate}
        choices={reservation.status === 'confirmed' && can(ctx, 'reservation.modify') ? await getBookingChoices(ctx) : { roomTypes: [], ratePlans: [] }}
        can={{
          modify: can(ctx, 'reservation.modify'),
          cancel: can(ctx, 'reservation.cancel'),
          noShow: can(ctx, 'reservation.no_show'),
          override: can(ctx, 'reservation.override_rate'),
        }}
        actions={{ modify: modifyReservation, cancel: cancelReservation, noShow: markNoShow, changeDeparture, preview: previewModification, previewDeparture }}
        rooms={roomFromInStay && can(ctx, 'room.assign')
          ? { choices: await getRoomChoices(ctx, reservation, roomFromInStay), from: roomFromInStay, assign: assignRoom, unassign: unassignRoom }
          : undefined}
      />
      <ReservationView reservation={reservation} calendar={ctx.fiscalCalendar} groupHref={reservation.group && can(ctx, 'group_block.read') ? `/dashboard/${ctx.propertySlug}/groups/${reservation.group.id}` : null} />
      <VehiclesPanel
        reservationId={reservation.id}
        vehicles={reservation.vehicles}
        property={property}
        edit={(reservation.status === 'confirmed' || reservation.status === 'checked_in') && can(ctx, 'reservation.modify') ? { save: saveVehicles } : null}
      />
      {channel && <ChannelOrigin channel={channel} propertySlug={ctx.propertySlug} timezone={ctx.timezone} canQueue />}
      {can(ctx, 'folio.read') && (
        <FolioPanel
          windows={windows}
          gateways={can(ctx, 'payment.collect') ? await getCollectableGateways(ctx) : []}
          intents={await getIntents(ctx, windows.map(w => w.id))}
          charges={canPost || canRoute ? await getPostableCharges(ctx) : []}
          currency={ctx.currency}
          property={property}
          reservationId={reservation.id}
          confirmationNo={reservation.confirmationNo}
          rules={await getRoutingRules(ctx, reservation.id)}
          can={{ post: canPost, reverse: can(ctx, 'folio.reverse'), transfer: can(ctx, 'folio.transfer'), routing: canRoute, collect: can(ctx, 'payment.collect'), refund: can(ctx, 'payment.refund') }}
          actions={{ post: postCharge, reverse: reversePosting, addWindow, transfer: transferPostings, addRule: addRoutingRule, removeRule: removeRoutingRule, pay: recordPayment, refund: refundPayment, createIntent: createPaymentIntent, checkIntent: checkPaymentIntent, gatewayRefund: refundViaGateway }}
        />
      )}
      {can(ctx, 'folio.read') && (can(ctx, 'city_ledger.transfer') || can(ctx, 'city_ledger.read')) && windows.length > 0 && (
        <WindowBilling
          options={await getBillingOptions(ctx, windows)}
          currency={ctx.currency}
          property={property}
          actions={can(ctx, 'city_ledger.transfer') ? { link: linkWindow, transfer: transferToCityLedger } : null}
        />
      )}
      {can(ctx, 'folio.read') && (
        <Invoices
          invoices={await getFolioInvoices(ctx, windows.map(w => w.id))}
          windows={windows}
          currency={ctx.currency}
          property={property}
          can={{ issue: can(ctx, 'invoice.issue'), creditNote: can(ctx, 'invoice.credit_note') }}
          actions={{ issue: issueInvoice, creditNote: issueCreditNote, print: printInvoice }}
        />
      )}
      {(canOrder || roomService.length > 0) && (
        canOrder
          ? (
              <RoomServiceProvider property={property} currency={ctx.currency} menu={await getOrderMenu(ctx)} place={placeKitchenOrder}>
                <RoomServicePanel stay={roomServiceStay} orders={roomService} currency={ctx.currency} canOrder />
              </RoomServiceProvider>
            )
          : <RoomServicePanel stay={roomServiceStay} orders={roomService} currency={ctx.currency} canOrder={false} />
      )}
      {registration && (
        <RegistrationPanel
          reservationId={reservation.id}
          registration={registration}
          property={property}
          timezone={ctx.timezone}
          openScan={openIdScan}
          edit={can(ctx, 'frontdesk.checkin') ? { save: updateRegistration, requestUpload: (await storageConfigured()) ? requestIdScanUpload : null } : null}
        />
      )}
    </>
  );
}
