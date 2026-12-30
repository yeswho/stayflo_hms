'use client';

import type { FrontDeskBoard as Board, BoardStay } from '../queries';
import type { PropertyAction, PropertyRef, RequestUpload, RoomOption, SavedScans } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { BedDouble, CalendarPlus, Car, DoorOpen, LogIn, LogOut, Printer, Search } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { StatStrip } from '@/components/StatStrip';
import { StatusBadge, StatusDot } from '@/components/StatusBadge';
import { HK_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { toDrafts } from '@/components/vehicleDrafts';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { formatAd } from '@/utils/nepali-date';
import { plateKey, plateMatches } from '@/utils/vehicles';
import { CheckInForm } from './CheckInForm';
import { CheckOutForm } from './FrontDeskActions';

const READY = new Set(['clean', 'inspected']);
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;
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
  /** The guest profile's saved ID scans; null without `guest.pii.read`. */
  savedScans: SavedScans | null;
  /** Extra row buttons for in-house stays, by reservation id (the restaurant's "Room service", Unit 5.4). */
  tools?: Record<string, React.ReactNode>;
  /** Where an empty arrivals list sends the desk, when the user may book (absent: no button). */
  links?: { newBooking?: string; walkIn?: string };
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
  const [plate, setPlate] = useState('');
  const [withVehicles, setWithVehicles] = useState(false);
  const tVehicle = useTranslations('Vehicles');
  const { board, property } = props;
  const base = `/dashboard/${property.propertySlug}/reservations`;
  const unassigned = board.arrivals.filter(s => s.status === 'confirmed' && !s.room).length;
  // Vehicles (FR-26.1): every stay on the board once, for the plate search; the in-house list's filter
  const everyStay = [...new Map([...board.inHouse, ...board.departures, ...board.arrivals].map(s => [s.id, s])).values()];
  const searching = plateKey(plate).length >= 3;
  const plateHits = searching ? everyStay.filter(s => s.status !== 'checked_out' && s.vehicles.some(v => plateMatches(v.plate, plate))) : [];
  const inHouseShown = withVehicles ? board.inHouse.filter(s => s.vehicles.length > 0) : board.inHouse;
  const parked = [...board.inHouse, ...board.departures.filter(s => s.status === 'checked_in')].filter(s => s.vehicles.length > 0).length;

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
      <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="num font-medium">{s.room.number}</span>
        {notReady && (
          <StatusBadge tone={s.room.outOfService ? 'danger' : HK_TONE[s.room.hkStatus]}>
            {s.room.outOfService ? tf('state_out_of_service') : tf(`hk_${s.room.hkStatus}`)}
          </StatusBadge>
        )}
      </span>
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
      {s.vehicles.length > 0 && (
        <span className="
          mt-0.5 flex items-center gap-1.5 truncate text-xs
          text-muted-foreground
        "
        >
          <Car aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="sr-only">{tVehicle('legend')}</span>
          <span className="truncate num">{s.vehicles.map(v => v.plate).join(', ')}</span>
        </span>
      )}
    </>
  );
  const nightsCell = (s: BoardStay) => (
    <span className="num whitespace-nowrap">
      {tf('nights', { count: daysBetween(s.arrival, s.departure) })}
      <span className="block text-xs text-muted-foreground">{t('until', { date: formatAd(s.departure, locale) })}</span>
    </span>
  );

  const r = board.rooms;
  const occupied = Object.values(r.hk).reduce((sum, row) => sum + row.occupied, 0);
  const sellable = Math.max(0, r.total - r.outOfOrder);
  const vacantReady = r.hk.inspected.vacant + r.hk.clean.vacant;
  const toArrive = board.arrivals.filter(s => s.status === 'confirmed').length;
  const toLeave = board.departures.filter(s => s.status === 'checked_in').length;
  const occupancy = sellable === 0 ? 0 : Math.round((occupied / sellable) * 100);

  return (
    <div className="space-y-6">
      <StatStrip
        label={t('kpi_label')}
        stats={[
          { label: t('arrivals'), value: board.arrivals.length, hint: t('kpi_to_arrive', { count: toArrive }) },
          { label: t('departures'), value: board.departures.length, hint: t('kpi_to_leave', { count: toLeave }) },
          { label: t('in_house'), value: board.inHouse.length, hint: t('kpi_occupied', { count: occupied }) },
          { label: t('kpi_occupancy'), value: `${occupancy}%`, hint: t('kpi_available', { count: vacantReady }) },
        ]}
      />
      <p
        role="status"
        className={notice
          ? `rounded-md border bg-card px-4 py-2.5 text-sm`
          : `sr-only`}
      >
        {notice}
      </p>
      <div className="
        grid grid-cols-[minmax(0,1fr)] gap-6
        xl:grid-cols-[minmax(0,1fr)_18rem]
      "
      >
        <div className="space-y-8">
          <section aria-labelledby="plate-heading" className="space-y-2">
            <h2 id="plate-heading" className="sr-only">{tVehicle('search_heading')}</h2>
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor="plate-search" className="relative">
                <span className="sr-only">{tVehicle('search_label')}</span>
                <Search
                  aria-hidden="true"
                  className="
                    pointer-events-none absolute top-1/2 left-2.5 size-4
                    -translate-y-1/2 text-muted-foreground
                  "
                />
                <Input
                  id="plate-search"
                  type="search"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-64 pl-8 num"
                  placeholder={tVehicle('search_placeholder')}
                  value={plate}
                  onChange={event => setPlate(event.target.value)}
                  aria-describedby="plate-results"
                />
              </label>
              <p
                id="plate-results"
                aria-live="polite"
                className="text-sm text-muted-foreground"
              >
                {searching
                  ? (plateHits.length === 0
                      ? tVehicle('search_none')
                      : tVehicle('search_count', { count: plateHits.length }))
                  : (plate.trim() === '' ? '' : tVehicle('search_short'))}
              </p>
            </div>
            {plateHits.length > 0 && (
              <ul className="divide-y rounded-lg border bg-card text-sm">
                {plateHits.map(s => (
                  <li
                    key={s.id}
                    className="
                      grid grid-cols-[7rem_minmax(0,1fr)_auto] items-center
                      gap-3 px-3 py-2
                    "
                  >
                    <span className="num font-medium">{s.vehicles.filter(v => plateMatches(v.plate, plate)).map(v => v.plate).join(', ')}</span>
                    <span className="truncate">
                      <Link
                        href={`${base}/${s.id}`}
                        className="
                          font-medium underline-offset-4
                          hover:underline
                        "
                      >
                        {s.guest.name}
                      </Link>
                      <span className="ml-2 text-muted-foreground">
                        {s.status === 'confirmed' ? t('plate_arriving') : t('until', { date: formatAd(s.departure, locale) })}
                      </span>
                    </span>
                    <span className="num font-medium">{s.room ? t('plate_room', { room: s.room.number }) : t('no_room')}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <StayList
            id="arrivals"
            title={t('arrivals')}
            count={board.arrivals.length}
            empty={(
              <EmptyState
                icon={LogIn}
                title={t('arrivals_empty')}
                description={t('arrivals_empty_hint')}
                action={(props.links?.newBooking || props.links?.walkIn) && (
                  <>
                    {props.links.newBooking && (
                      <Button asChild size="sm">
                        <Link href={props.links.newBooking}>
                          <CalendarPlus aria-hidden="true" />
                          {t('new_booking')}
                        </Link>
                      </Button>
                    )}
                    {props.links.walkIn && (
                      <Button asChild size="sm" variant="outline">
                        <Link href={props.links.walkIn}>
                          <DoorOpen aria-hidden="true" />
                          {t('walk_in')}
                        </Link>
                      </Button>
                    )}
                  </>
                )}
              />
            )}
            stays={board.arrivals}
            headers={[t('col_room'), t('col_guest'), t('col_stay')]}
            cells={s => ({ room: roomCell(s), guest: guestCell(s), stay: nightsCell(s) })}
            tools={props.can.assign && unassigned > 0 && (
              <Button type="button" size="sm" variant="outline" pending={assigning} onClick={assign}>
                {assigning ? t('assigning') : t('assign', { count: unassigned })}
              </Button>
            )}
            action={s => s.status === 'checked_in'
              ? <StatusBadge tone="ok">{t('arrived')}</StatusBadge>
              : props.can.checkIn && (
                <Button type="button" size="sm" pending={loadingId === s.id} onClick={() => startCheckIn(s)}>
                  {loadingId === s.id ? tf('rooms_loading') : tf('check_in')}
                  <span className="sr-only">{` ${s.guest.name}`}</span>
                </Button>
              )}
          />

          <StayList
            id="departures"
            title={t('departures')}
            count={board.departures.length}
            empty={<EmptyState icon={LogOut} title={t('departures_empty')} description={t('departures_empty_hint')} />}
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
              ? <StatusBadge tone="neutral">{t('left')}</StatusBadge>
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
            count={inHouseShown.length}
            empty={withVehicles && board.inHouse.length > 0
              ? (
                  <EmptyState
                    icon={Car}
                    title={tVehicle('filter_empty')}
                    description={tVehicle('filter_empty_hint')}
                  />
                )
              : <EmptyState icon={BedDouble} title={t('in_house_empty')} description={t('in_house_empty_hint')} />}
            stays={inHouseShown}
            tools={board.inHouse.length > 0 && (
              <span className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className={check} checked={withVehicles} onChange={event => setWithVehicles(event.target.checked)} />
                  {tVehicle('filter_with')}
                </label>
                {parked > 0 && (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/dashboard/${property.propertySlug}/vehicles`} target="_blank" rel="noopener">
                      <Printer aria-hidden="true" />
                      {tVehicle('print_list')}
                    </Link>
                  </Button>
                )}
              </span>
            )}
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
              guest={{ id: open.stay.guest.id, name: open.stay.guest.name, nationality: open.stay.guest.nationality, href: `/dashboard/guests/${open.stay.guest.id}` }}
              propertySlug={property.propertySlug}
              can={{ overrideRoom: props.can.overrideRoom, pii: props.can.pii }}
              requestUpload={props.requestUpload}
              savedScans={props.savedScans}
              cardHref={`${base}/${open.stay.id}/registration`}
              vehicles={toDrafts(open.stay.vehicles)}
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
  const counted = vacant + occupied;

  return (
    <section
      aria-labelledby="rooms-heading"
      className="self-start rounded-lg border bg-card"
    >
      <div className="flex items-baseline justify-between border-b px-4 py-3">
        <h2 id="rooms-heading" className="text-sm font-semibold">{t('rooms')}</h2>
        <span className="num text-sm text-muted-foreground">{r.total}</span>
      </div>
      {counted > 0 && (
        <div
          aria-hidden="true"
          className="
            mx-4 mt-4 flex h-1.5 gap-px overflow-hidden rounded-full bg-muted
          "
        >
          {rows.filter(row => row.vacant + row.occupied > 0).map(row => (
            <StatusDot
              key={row.status}
              tone={HK_TONE[row.status]}
              className="h-full rounded-none"
              style={{ width: `${((row.vacant + row.occupied) / counted) * 100}%` }}
            />
          ))}
        </div>
      )}
      <table className="mt-2 w-full text-sm">
        <caption className="sr-only">{t('rooms_caption')}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 text-left font-medium">{t('col_status')}</th>
            <th scope="col" className="p-2 text-right font-medium">{t('vacant')}</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{t('occupied')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.status}>
              <th scope="row" className="px-4 py-1.5 text-left font-normal">
                <span className="inline-flex items-center gap-2">
                  <StatusDot tone={HK_TONE[row.status]} />
                  {tf(`hk_${row.status}`)}
                </span>
              </th>
              <td className="px-2 py-1.5 text-right num">{row.vacant}</td>
              <td className="px-4 py-1.5 text-right num">{row.occupied}</td>
            </tr>
          ))}
          <tr className="border-t font-medium">
            <th scope="row" className="px-4 py-2 text-left font-medium">{t('total')}</th>
            <td className="p-2 text-right num">{vacant}</td>
            <td className="px-4 py-2 text-right num">{occupied}</td>
          </tr>
        </tbody>
      </table>
      <p className="
        flex items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground
      "
      >
        <StatusDot tone={r.outOfOrder > 0 ? 'danger' : 'neutral'} />
        {t('blocked', { ooo: r.outOfOrder, oos: r.outOfService })}
      </p>
    </section>
  );
}

function StayList(props: {
  id: string;
  title: string;
  count: number;
  empty: React.ReactNode;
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
        <h2 id={`${props.id}-heading`} className="text-sm font-semibold">
          {props.title}
          <span className="ml-2 num font-normal text-muted-foreground">{props.count}</span>
        </h2>
        {props.tools}
      </div>
      {props.stays.length === 0
        ? props.empty
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-136 table-fixed text-sm">
                <colgroup>
                  <col className="w-28" />
                  <col />
                  <col className="w-36" />
                  <col className="w-32" />
                </colgroup>
                <caption className="sr-only">{props.title}</caption>
                <thead className="
                  border-b bg-muted/40 text-xs text-muted-foreground
                "
                >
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
                          border-b transition-colors duration-150
                          last:border-0
                          hover:bg-accent/50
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
