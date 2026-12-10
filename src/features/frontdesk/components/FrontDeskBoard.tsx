'use client';

import type { FrontDeskBoard as Board, BoardStay } from '../queries';
import type { PropertyAction, PropertyRef, RequestUpload, RoomOption } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { formatAd } from '@/utils/nepali-date';
import { CheckInForm } from './CheckInForm';
import { CheckOutForm } from './FrontDeskActions';

const READY = new Set(['clean', 'inspected']);
type Open = { mode: 'check_in'; stay: BoardStay; rooms: RoomOption[] } | { mode: 'check_out'; stay: BoardStay } | null;

/**
 * The front desk's day (FR-8.1, Unit 2.8): the rooms by housekeeping status and occupancy, then today's
 * arrivals, departures and guests in the house, each with its next step. Check-in and check-out open the
 * same side sheets as the reservation page; "Assign rooms" auto-assigns the arrivals still without one.
 */
export function FrontDeskBoard(props: {
  board: Board;
  property: PropertyRef;
  businessDate: string;
  calendar: FiscalCalendar;
  can: { checkIn: boolean; checkOut: boolean; assign: boolean; overrideRoom: boolean; pii: boolean; settleWithBalance: boolean };
  actions: {
    checkIn: PropertyAction;
    checkOut: PropertyAction;
    autoAssign: PropertyAction;
    lookupRooms: (propertySlug: string, input: { reservationId: string; roomTypeId: string; departure: string }) => Promise<RoomOption[] | null>;
  };
  requestUpload: RequestUpload | null;
  /** Extra row buttons for in-house stays, by reservation id (the restaurant's "Room service", Unit 5.4). */
  tools?: Record<string, React.ReactNode>;
}) {
  const t = useTranslations('FrontDeskBoard');
  const tf = useTranslations('FrontDesk');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [open, setOpen] = useState<Open>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [assigning, startAssign] = useTransition();
  const { board, property } = props;
  const base = `/dashboard/${property.propertySlug}/reservations`;
  const unassigned = board.arrivals.filter(s => s.status === 'confirmed' && !s.room).length;

  const done = (message: string) => {
    setOpen(null);
    setNotice(message);
    router.refresh();
  };
  const startCheckIn = async (stay: BoardStay) => {
    setNotice(null);
    setLoadingId(stay.id);
    const rooms = await props.actions.lookupRooms(property.propertySlug, { reservationId: stay.id, roomTypeId: stay.roomTypeId, departure: stay.departure });
    setLoadingId(null);
    if (!rooms) {
      setNotice(tf('error_rooms'));
      return;
    }
    setKey(crypto.randomUUID());
    setOpen({ mode: 'check_in', stay, rooms });
  };
  const startCheckOut = (stay: BoardStay) => {
    setNotice(null);
    setKey(crypto.randomUUID());
    setOpen({ mode: 'check_out', stay });
  };
  const assign = () => startAssign(async () => {
    const result = await props.actions.autoAssign({ ...property, input: { date: props.businessDate }, idempotencyKey: crypto.randomUUID() });
    const data = result.ok ? (result.data as { assigned: number; unassigned: unknown[] }) : null;
    setNotice(data ? t('assigned', { assigned: data.assigned, left: data.unassigned.length }) : t('error_assign'));
    router.refresh();
  });

  const roomCell = (s: BoardStay) => {
    if (!s.room) {
      return <span className="text-muted-foreground">{t('no_room')}</span>;
    }
    const notReady = s.status === 'confirmed' && (!READY.has(s.room.hkStatus) || s.room.outOfService);
    return (
      <>
        <span className="num font-medium">{s.room.number}</span>
        {notReady && (
          <span className="ml-2 text-xs text-destructive">
            {s.room.outOfService ? tf('state_out_of_service') : tf(`hk_${s.room.hkStatus}`)}
          </span>
        )}
      </>
    );
  };
  const guestCell = (s: BoardStay) => (
    <>
      <Link
        href={`${base}/${s.id}`}
        className="
          font-medium underline-offset-4
          hover:underline
        "
      >
        {s.guest.name}
      </Link>
      {s.guest.vip && (
        <span className="ml-2 rounded-sm border px-1 text-xs font-medium">
          {t('vip')}
        </span>
      )}
      <span className="block num text-xs text-muted-foreground">
        {s.confirmationNo}
        {' · '}
        {s.roomTypeCode}
      </span>
    </>
  );
  const nightsCell = (s: BoardStay) => (
    <span className="num whitespace-nowrap">
      {tf('nights', { count: daysBetween(s.arrival, s.departure) })}
      <span className="block text-xs text-muted-foreground">{t('until', { date: formatAd(s.departure, locale) })}</span>
    </span>
  );

  return (
    <div className="space-y-4">
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      <div className="
        grid grid-cols-[minmax(0,1fr)] gap-8
        lg:grid-cols-[minmax(0,1fr)_16rem]
      "
      >
        <div className="space-y-8">
          <StayList
            id="arrivals"
            title={t('arrivals')}
            count={board.arrivals.length}
            empty={t('arrivals_empty')}
            stays={board.arrivals}
            headers={[t('col_room'), t('col_guest'), t('col_stay')]}
            cells={s => ({ room: roomCell(s), guest: guestCell(s), stay: nightsCell(s) })}
            tools={props.can.assign && unassigned > 0 && (
              <Button type="button" size="sm" variant="outline" disabled={assigning} onClick={assign}>
                {assigning ? t('assigning') : t('assign', { count: unassigned })}
              </Button>
            )}
            action={s => s.status === 'checked_in'
              ? <span className="text-xs text-muted-foreground">{t('arrived')}</span>
              : props.can.checkIn && (
                <Button type="button" size="sm" disabled={loadingId === s.id} onClick={() => startCheckIn(s)}>
                  {loadingId === s.id ? tf('rooms_loading') : tf('check_in')}
                  <span className="sr-only">{` ${s.guest.name}`}</span>
                </Button>
              )}
          />

          <StayList
            id="departures"
            title={t('departures')}
            count={board.departures.length}
            empty={t('departures_empty')}
            stays={board.departures}
            headers={[t('col_room'), t('col_guest'), t('col_stay')]}
            cells={s => ({
              room: roomCell(s),
              guest: guestCell(s),
              stay: s.departure < props.businessDate
                ? <span className="text-xs text-destructive">{t('overdue', { date: formatAd(s.departure, locale) })}</span>
                : nightsCell(s),
            })}
            action={s => s.status === 'checked_out'
              ? <span className="text-xs text-muted-foreground">{t('left')}</span>
              : (
                  <span className="inline-flex gap-2">
                    {props.tools?.[s.id]}
                    {props.can.checkOut && (
                      <Button type="button" size="sm" onClick={() => startCheckOut(s)}>
                        {tf('check_out')}
                        <span className="sr-only">{` ${s.guest.name}`}</span>
                      </Button>
                    )}
                  </span>
                )}
          />

          <StayList
            id="in-house"
            title={t('in_house')}
            count={board.inHouse.length}
            empty={t('in_house_empty')}
            stays={board.inHouse}
            headers={[t('col_room'), t('col_guest'), t('col_stay')]}
            cells={s => ({ room: roomCell(s), guest: guestCell(s), stay: nightsCell(s) })}
            action={s => (
              <span className="inline-flex gap-2">
                {props.tools?.[s.id]}
                {props.can.checkOut && (
                  <Button type="button" size="sm" variant="ghost" onClick={() => startCheckOut(s)}>
                    {tf('check_out')}
                    <span className="sr-only">{` ${s.guest.name}`}</span>
                  </Button>
                )}
              </span>
            )}
          />
        </div>
        <RoomCounts rooms={board.rooms} />
      </div>

      <Sheet open={open !== null} onOpenChange={value => !value && setOpen(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open?.mode === 'check_in' && (
            <CheckInForm
              title={tf('check_in_title', { number: open.stay.confirmationNo })}
              description={tf('check_in_description')}
              rooms={open.rooms}
              guest={{ name: open.stay.guest.name, nationality: open.stay.guest.nationality, href: `/dashboard/guests/${open.stay.guest.id}` }}
              propertySlug={property.propertySlug}
              can={{ overrideRoom: props.can.overrideRoom, pii: props.can.pii }}
              requestUpload={props.requestUpload}
              cardHref={`${base}/${open.stay.id}/registration`}
              submit={fields => props.actions.checkIn({ ...property, input: { reservationId: open.stay.id, version: open.stay.version, ...fields }, idempotencyKey: key })}
              onDone={data => done(tf('checked_in', { room: (data as { roomNumber: string }).roomNumber }))}
            />
          )}
          {open?.mode === 'check_out' && (
            <CheckOutForm
              stay={open.stay}
              property={property}
              businessDate={props.businessDate}
              calendar={props.calendar}
              actions={{ checkOut: props.actions.checkOut }}
              canLeaveBalance={props.can.settleWithBalance}
              submissionKey={key}
              onDone={done}
              onClose={() => setOpen(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RoomCounts(props: { rooms: Board['rooms'] }) {
  const t = useTranslations('FrontDeskBoard');
  const tf = useTranslations('FrontDesk');
  const r = props.rooms;
  const rows = (['inspected', 'clean', 'dirty', 'pickup'] as const).map(status => ({ status, ...r.hk[status] }));
  const vacant = rows.reduce((sum, row) => sum + row.vacant, 0);
  const occupied = rows.reduce((sum, row) => sum + row.occupied, 0);

  return (
    <section aria-labelledby="rooms-heading">
      <h2 id="rooms-heading" className="mb-2 text-sm font-medium">
        {t('rooms')}
        <span className="ml-2 num font-normal text-muted-foreground">{r.total}</span>
      </h2>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('rooms_caption')}</caption>
          <thead className="border-b text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">{t('col_status')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('vacant')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('occupied')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.status} className="border-b">
                <th scope="row" className="px-3 py-1.5 text-left font-normal">{tf(`hk_${row.status}`)}</th>
                <td className="px-3 py-1.5 text-right num">{row.vacant}</td>
                <td className="px-3 py-1.5 text-right num">{row.occupied}</td>
              </tr>
            ))}
            <tr className="border-b font-medium">
              <th scope="row" className="px-3 py-1.5 text-left font-medium">{t('total')}</th>
              <td className="px-3 py-1.5 text-right num">{vacant}</td>
              <td className="px-3 py-1.5 text-right num">{occupied}</td>
            </tr>
          </tbody>
        </table>
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t('blocked', { ooo: r.outOfOrder, oos: r.outOfService })}
        </p>
      </div>
    </section>
  );
}

function StayList(props: {
  id: string;
  title: string;
  count: number;
  empty: string;
  stays: BoardStay[];
  headers: [string, string, string];
  cells: (stay: BoardStay) => { room: React.ReactNode; guest: React.ReactNode; stay: React.ReactNode };
  action: (stay: BoardStay) => React.ReactNode;
  tools?: React.ReactNode;
}) {
  const t = useTranslations('FrontDeskBoard');
  return (
    <section aria-labelledby={`${props.id}-heading`}>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
        <h2 id={`${props.id}-heading`} className="text-sm font-medium">
          {props.title}
          <span className="ml-2 num font-normal text-muted-foreground">{props.count}</span>
        </h2>
        {props.tools}
      </div>
      {props.stays.length === 0
        ? (
            <p className="
              rounded-md border border-dashed bg-card p-4 text-sm
              text-muted-foreground
            "
            >
              {props.empty}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full min-w-136 table-fixed text-sm">
                <colgroup>
                  <col className="w-28" />
                  <col />
                  <col className="w-36" />
                  <col className="w-32" />
                </colgroup>
                <caption className="sr-only">{props.title}</caption>
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    {props.headers.map(h => (
                      <th
                        key={h}
                        scope="col"
                        className="px-3 py-2 text-left font-medium"
                      >
                        {h}
                      </th>
                    ))}
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">
                        {t('col_action')}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.stays.map((s) => {
                    const { room, guest, stay } = props.cells(s);
                    return (
                      <tr
                        key={s.id}
                        className="
                          border-b
                          last:border-0
                        "
                      >
                        <td className="px-3 py-2 whitespace-nowrap">{room}</td>
                        <td className="truncate px-3 py-2">{guest}</td>
                        <td className="px-3 py-2">{stay}</td>
                        <td className="px-3 py-2 text-right">{props.action(s)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}
