'use client';

import type { PropertyAction, PropertyRef, RequestUpload, RoomOption, SavedScans } from './types';
import type { VehicleDraft } from '@/components/vehicleDrafts';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toDrafts } from '@/components/vehicleDrafts';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { CheckOutInput } from '../model';
import { CheckInForm } from './CheckInForm';

type Stay = {
  id: string;
  version: number;
  confirmationNo: string;
  status: string;
  arrival: string;
  departure: string;
  guest: { id: string; name: string; nationality: string | null };
  /** Vehicles on file (FR-26.1), shown on the check-in sheet. */
  vehicles?: { plate: string; kind: VehicleDraft['kind']; note: string | null }[];
};
type Mode = 'check_in' | 'check_out' | null;

/**
 * The front desk's actions on a reservation (FR-8.2, FR-8.4, FR-8.5): check in a confirmed arrival of the
 * business date, check out a guest in the house (early if before the departure day), and print the
 * registration card. A later or earlier departure is a reservation change (ReservationActions). Each opens a side sheet; the reservation page reloads after it.
 */
export function FrontDeskActions(props: {
  stay: Stay;
  property: PropertyRef;
  businessDate: string;
  calendar: FiscalCalendar;
  can: { checkIn: boolean; checkOut: boolean; overrideRoom: boolean; pii: boolean; settleWithBalance: boolean };
  /** Rooms of the stay's type for check-in, from the arrival night. */
  rooms: RoomOption[];
  actions: { checkIn: PropertyAction; checkOut: PropertyAction };
  requestUpload: RequestUpload | null;
  /** The guest profile's saved ID scans; null without `guest.pii.read`. */
  savedScans: SavedScans | null;
}) {
  const t = useTranslations('FrontDesk');
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const s = props.stay;
  const base = `/dashboard/${props.property.propertySlug}/reservations/${s.id}`;
  const canCheckIn = props.can.checkIn && s.status === 'confirmed' && s.arrival === props.businessDate;
  const inHouse = s.status === 'checked_in';
  const open = (next: Mode) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setMode(next);
  };
  const done = (message: string) => {
    setMode(null);
    setNotice(message);
    router.refresh();
  };

  if (!canCheckIn && !inHouse && s.status !== 'checked_out' && s.status !== 'confirmed') {
    return null;
  }
  return (
    <>
      <p role="status" className={notice ? 'mb-4 text-sm' : 'sr-only'}>{notice}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {canCheckIn && <Button type="button" size="sm" onClick={() => open('check_in')}>{t('check_in')}</Button>}
        {inHouse && props.can.checkOut && <Button type="button" size="sm" onClick={() => open('check_out')}>{t('check_out')}</Button>}
        <Link
          href={`${base}/registration`}
          className="
            px-2 text-sm underline-offset-4
            hover:underline
          "
        >
          {t('card_open')}
        </Link>
      </div>
      <Sheet open={mode !== null} onOpenChange={value => !value && setMode(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {mode === 'check_in' && (
            <CheckInForm
              title={t('check_in_title', { number: s.confirmationNo })}
              description={t('check_in_description')}
              rooms={props.rooms}
              guest={{ id: s.guest.id, name: s.guest.name, nationality: s.guest.nationality, href: `/dashboard/guests/${s.guest.id}` }}
              propertySlug={props.property.propertySlug}
              can={{ overrideRoom: props.can.overrideRoom, pii: props.can.pii }}
              requestUpload={props.requestUpload}
              savedScans={props.savedScans}
              cardHref={`${base}/registration`}
              vehicles={toDrafts(s.vehicles ?? [])}
              submit={fields => props.actions.checkIn({ ...props.property, input: { reservationId: s.id, version: s.version, ...fields }, idempotencyKey: key })}
              onDone={data => done(t('checked_in', { room: (data as { roomNumber: string }).roomNumber }))}
            />
          )}
          {mode === 'check_out' && <CheckOutForm {...props} canLeaveBalance={props.can.settleWithBalance} submissionKey={key} onDone={done} onClose={() => setMode(null)} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

/** One stay date in AD, with its BS date under it in the Nepal calendar. */
function StayDate(props: { date: string; calendar: FiscalCalendar }) {
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  return (
    <>
      <time dateTime={props.date} className="block num">{formatAd(props.date, locale)}</time>
      {props.calendar === 'nepal' && isAdInBsRange(props.date) && (
        <span className="block text-xs text-muted-foreground">
          {formatBs(adToBs(props.date), { locale })}
        </span>
      )}
    </>
  );
}

/** The check-out sheet's body (FR-8.4, FR-8.5), for the reservation page and the front-desk board. */
export function CheckOutForm(props: {
  stay: Pick<Stay, 'id' | 'version' | 'confirmationNo' | 'arrival' | 'departure'>;
  property: PropertyRef;
  businessDate: string;
  calendar: FiscalCalendar;
  actions: { checkOut: PropertyAction };
  /** May check a guest out while the folios owe money (`folio.settle_with_balance`). */
  canLeaveBalance: boolean;
  submissionKey: string;
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const t = useTranslations('FrontDesk');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const s = props.stay;
  // Before the departure day the stay ends today; a guest leaving on the arrival day keeps the first night
  const leaving = s.departure > props.businessDate ? (props.businessDate > s.arrival ? props.businessDate : addDays(s.arrival, 1)) : s.departure;
  const released = daysBetween(leaving, s.departure);
  // The balance the server refused check-out for; a manager may then leave it outstanding
  const [owed, setOwed] = useState<string | null>(null);
  const [leaveBalance, setLeaveBalance] = useState(false);
  const form = useActionForm(
    CheckOutInput,
    async (input) => {
      const result = await props.actions.checkOut({ ...props.property, input, idempotencyKey: props.submissionKey });
      if (!result.ok && result.error.fieldErrors?.balance?.[0]) {
        setOwed(result.error.fieldErrors.balance[0]);
      }
      return result;
    },
    () => props.onDone(t('checked_out')),
    { detailKeys: ['balance', 'status', 'version', 'kitchenOrders'], summary: errors => (errors.version ? t('error_version') : errors.kitchenOrders ? t('error_kitchen_orders', { count: errors.kitchenOrders.length, tickets: errors.kitchenOrders.join(', ') }) : errors.balance ? (props.canLeaveBalance ? t('error_balance_manager', { amount: errors.balance[0] ?? '' }) : t('error_balance', { amount: errors.balance[0] ?? '' })) : errors.status ? t('error_status') : undefined) },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ reservationId: s.id, version: s.version, settleWithBalance: owed !== null && leaveBalance });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('check_out_title', { number: s.confirmationNo })}</SheetTitle>
        <SheetDescription>{t('check_out_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5 text-sm">
        <dl className="divide-y rounded-md border bg-card">
          <div className="grid grid-cols-[8rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{t('booked_departure')}</dt>
            <dd><StayDate date={s.departure} calendar={props.calendar} /></dd>
          </div>
          <div className="grid grid-cols-[8rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{t('leaving')}</dt>
            <dd><StayDate date={props.businessDate} calendar={props.calendar} /></dd>
          </div>
        </dl>
        {released > 0 && <p>{t('early', { count: released, date: formatAd(leaving, locale) })}</p>}
        <p className="text-xs text-muted-foreground">{t('folio_note')}</p>
        {owed !== null && props.canLeaveBalance && (
          <label className="
            flex items-start gap-2 rounded-md border bg-card px-3 py-2.5
          "
          >
            <input
              type="checkbox"
              className="
                mt-0.5 size-4 accent-primary
                focus-visible:outline-2 focus-visible:outline-offset-2
                focus-visible:outline-ring
              "
              checked={leaveBalance}
              onChange={event => setLeaveBalance(event.target.checked)}
            />
            <span>
              {t('leave_balance', { amount: owed })}
              <span className="block text-xs text-muted-foreground">{t('leave_balance_hint')}</span>
            </span>
          </label>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={props.onClose}>{t('back')}</Button>
          <Button type="submit" className="flex-1" pending={form.pending}>{form.pending ? t('saving') : t('confirm_check_out')}</Button>
        </div>
      </SheetFooter>
    </form>
  );
}
