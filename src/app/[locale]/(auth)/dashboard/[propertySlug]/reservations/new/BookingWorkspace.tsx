'use client';

import type { WalkInTools } from '@/features/frontdesk/components/WalkInPanel';
import type { GuestIdScanActions, GuestLookup, OrgAction } from '@/features/guests/components/types';
import type { AvailabilityQuery } from '@/features/rates/components/AvailabilityPanel';
import type { AvailabilityResult } from '@/features/rates/components/types';
import type { BookingOffer, BookingStay, PropertyAction, PropertyRef } from '@/features/reservations/components/types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import type { VehicleKind } from '@/utils/vehicles';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { WalkInPanel } from '@/features/frontdesk/components/WalkInPanel';
import { formatPhone } from '@/features/guests';
import { GuestForm } from '@/features/guests/components/GuestForm';
import { GuestPicker } from '@/features/guests/components/GuestPicker';
import { NothingToQuote, UnpricedNotice } from '@/features/rates/components/AvailabilityManager';
import { AvailabilityPanel } from '@/features/rates/components/AvailabilityPanel';
import { BookingForm } from '@/features/reservations/components/BookingForm';
import { useRouter } from '@/libs/I18nNavigation';

type GuestChoice = { id: string; name: string; detail: string; nationality: string | null };

/**
 * The booking page (Unit 2.2): composes three features, which is why it lives with the route (features
 * reach each other only through server-side APIs). Left: the availability panel (rates). Right: the guest
 * (guests) and the booking form (reservations). A new search clears the chosen offer, because its price
 * belonged to the old stay. With `walkIn` (Unit 2.7), the stay starts on the business date and the right
 * side checks the guest in instead of booking.
 */
type VehicleLookup = (propertySlug: string, guestId: string) => Promise<{ plate: string; kind: VehicleKind; note: string | null }[] | null>;

export function BookingWorkspace(props: {
  property: PropertyRef;
  /** The property's country: local guest phone numbers get its code (Unit 8.1). */
  country: string;
  initialQuery: AvailabilityQuery;
  initialResult: AvailabilityResult | null;
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  currency: string;
  canOverride: boolean;
  canCreateGuest: boolean;
  canSeePii: boolean;
  lookupAvailability: (propertySlug: string, search: unknown) => Promise<AvailabilityResult | null>;
  lookupGuests: GuestLookup;
  createGuest: OrgAction;
  revealGuestPii: OrgAction;
  /** ID scans for a new guest; with `guest.pii.read`. */
  guestIdScans?: GuestIdScanActions;
  createReservation: PropertyAction;
  /** A returning guest's last vehicles (FR-26.1), offered on the booking and the walk-in check-in. */
  lookupVehicles?: VehicleLookup;
  walkIn?: WalkInTools;
}) {
  const t = useTranslations('Booking');
  const router = useRouter();
  const [query, setQuery] = useState(props.initialQuery);
  const [result, setResult] = useState(props.initialResult);
  const [searching, startSearch] = useTransition();
  const [selected, setSelected] = useState<{ roomTypeId: string; ratePlanId: string } | null>(null);
  const [guest, setGuest] = useState<GuestChoice | null>(null);
  const [creatingGuest, setCreatingGuest] = useState(false);
  const [guestKey, setGuestKey] = useState('');
  const [bookingKey, setBookingKey] = useState(() => crypto.randomUUID());
  const [notice, setNotice] = useState<string | null>(null);

  const search = (next: AvailabilityQuery, message: string | null = null) => {
    setSelected(null);
    setNotice(message);
    startSearch(async () => {
      setResult(await props.lookupAvailability(props.property.propertySlug, next));
      setQuery(next);
    });
  };

  const stay: BookingStay | null = result?.ok
    ? { arrival: query.arrival, departure: query.departure, adults: Number.parseInt(query.adults, 10), children: Number.parseInt(query.children, 10) }
    : null;
  const type = result?.ok ? result.types.find(x => x.id === selected?.roomTypeId) : undefined;
  const plan = type?.plans.find(x => x.id === selected?.ratePlanId);
  const offer: BookingOffer | null = type && plan && plan.quote.ok && result?.ok
    ? {
        roomType: { id: type.id, code: type.code, name: type.name },
        plan: { id: plan.id, code: plan.code, name: plan.name, mealPlan: plan.mealPlan, taxInclusive: plan.taxInclusive },
        nights: result.nights,
        totalMinor: plan.quote.totalMinor,
      }
    : null;

  return (
    <div className="
      grid gap-8
      lg:grid-cols-[minmax(0,1fr)_22rem]
    "
    >
      <section aria-labelledby="stay-heading" className="min-w-0 space-y-3">
        <h2 id="stay-heading" className="text-sm font-medium">{t('section_stay')}</h2>
        <p role="status" className={notice || searching ? 'text-sm' : 'sr-only'}>{searching ? t('searching') : notice}</p>
        <AvailabilityPanel
          query={query}
          result={result}
          businessDate={props.businessDate}
          horizonEnd={props.horizonEnd}
          calendar={props.calendar}
          onSearch={next => search(next)}
          arrivalFixed={Boolean(props.walkIn)}
          empty={<NothingToQuote base={`/dashboard/${props.property.propertySlug}`} />}
          unpriced={<UnpricedNotice base={`/dashboard/${props.property.propertySlug}`} />}
          onSelect={(choice) => {
            setSelected(choice);
            setBookingKey(crypto.randomUUID());
          }}
          selected={selected}
        />
      </section>

      <div className="
        space-y-8
        lg:sticky lg:top-6 lg:self-start
      "
      >
        <section aria-labelledby="guest-heading" className="space-y-3">
          <h2 id="guest-heading" className="text-sm font-medium">{t('section_guest')}</h2>
          {guest
            ? (
                <div className="
                  flex items-start justify-between gap-3 rounded-md border
                  bg-card px-4 py-2.5 text-sm
                "
                >
                  <div>
                    <p className="font-medium">{guest.name}</p>
                    <p className="num text-xs text-muted-foreground">{guest.detail || t('no_contact')}</p>
                  </div>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setGuest(null)}>{t('change_guest')}</Button>
                </div>
              )
            : (
                <div className="space-y-2">
                  <GuestPicker
                    id="booking-guest"
                    label={t('find_guest')}
                    lookup={props.lookupGuests}
                    onSelect={g => setGuest({
                      id: g.id,
                      name: `${g.firstName} ${g.lastName}`.trim(),
                      detail: [g.phone && formatPhone(g.phone), g.email].filter(Boolean).join(' · '),
                      nationality: g.nationality,
                    })}
                  />
                  {props.canCreateGuest && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setGuestKey(crypto.randomUUID());
                        setCreatingGuest(true);
                      }}
                    >
                      {t('new_guest')}
                    </Button>
                  )}
                </div>
              )}
        </section>

        {props.walkIn && (
          <WalkInPanel
            property={props.property}
            offer={offer && { roomTypeId: offer.roomType.id, ratePlanId: offer.plan.id, label: `${offer.roomType.code} · ${offer.plan.code}`, nights: offer.nights, totalMinor: offer.totalMinor }}
            stay={stay}
            guest={guest}
            currency={props.currency}
            tools={props.walkIn}
            lookupVehicles={props.lookupVehicles}
            onDone={({ id }) => router.push(`/dashboard/${props.property.propertySlug}/reservations/${id}`)}
          />
        )}
        {!props.walkIn && (
          <BookingForm
            property={props.property}
            offer={offer}
            stay={stay}
            guest={guest}
            currency={props.currency}
            calendar={props.calendar}
            canOverride={props.canOverride}
            createReservation={props.createReservation}
            lookupVehicles={props.lookupVehicles}
            submissionKey={bookingKey}
            onBooked={({ id }) => router.push(`/dashboard/${props.property.propertySlug}/reservations/${id}`)}
            onStale={() => search(query, t('stale_notice'))}
          />
        )}
      </div>

      {props.canCreateGuest && (
        <Sheet open={creatingGuest} onOpenChange={setCreatingGuest}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{t('new_guest')}</SheetTitle>
              <SheetDescription>{t('new_guest_description')}</SheetDescription>
            </SheetHeader>
            {creatingGuest && (
              <GuestForm
                canSeePii={props.canSeePii}
                submit={props.createGuest}
                reveal={props.revealGuestPii}
                idScans={props.guestIdScans}
                submissionKey={guestKey}
                phoneCountry={props.country}
                onSaved={({ id }, values) => {
                  setCreatingGuest(false);
                  setGuest({
                    id,
                    name: `${values.firstName} ${values.lastName}`.trim(),
                    detail: [values.phone, values.email].filter(Boolean).join(' · '),
                    nationality: values.nationality || null,
                  });
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
