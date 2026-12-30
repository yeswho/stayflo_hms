'use client';

import type { VehicleLookup } from './CheckInForm';
import type { PropertyAction, PropertyRef, RequestUpload, RoomOption, SavedScans } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { formatMoney } from '@/utils/money';
import { CheckInForm } from './CheckInForm';

export type WalkInTools = {
  lookupRooms: (propertySlug: string, input: { roomTypeId: string; departure: string }) => Promise<RoomOption[] | null>;
  walkIn: PropertyAction;
  requestUpload: RequestUpload | null;
  /** The guest profile's saved ID scans; null without `guest.pii.read`. */
  savedScans: SavedScans | null;
  can: { overrideRoom: boolean; pii: boolean };
};

/**
 * The walk-in side of the booking page (FR-8.3): once a room type, plan and guest are chosen for a stay
 * from tonight, the check-in sheet picks the room and takes the registration, and one action books and
 * checks in together. The price is the plan's; a walk-in pays at the desk.
 */
export function WalkInPanel(props: {
  property: PropertyRef;
  offer: { roomTypeId: string; ratePlanId: string; label: string; nights: number; totalMinor: bigint } | null;
  stay: { departure: string; adults: number; children: number } | null;
  guest: { id: string; name: string; nationality: string | null } | null;
  currency: string;
  tools: WalkInTools;
  /** A returning guest's last vehicles (FR-26.1), offered on the check-in sheet. */
  lookupVehicles?: VehicleLookup;
  onDone: (result: { id: string; confirmationNo: string; roomNumber: string }) => void;
}) {
  const t = useTranslations('FrontDesk');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [open, setOpen] = useState(false);
  const [rooms, setRooms] = useState<RoomOption[] | null>(null);
  const [key, setKey] = useState('');
  const [loadError, setLoadError] = useState(false);
  const { offer, stay, guest } = props;
  const ready = offer && stay && guest;

  const start = async () => {
    if (!offer || !stay) {
      return;
    }
    setKey(crypto.randomUUID());
    setRooms(null);
    setLoadError(false);
    setOpen(true);
    const found = await props.tools.lookupRooms(props.property.propertySlug, { roomTypeId: offer.roomTypeId, departure: stay.departure });
    if (found) {
      setRooms(found);
    } else {
      setLoadError(true);
      setOpen(false);
    }
  };

  return (
    <section aria-labelledby="walk-in-heading" className="space-y-3">
      <h2 id="walk-in-heading" className="text-sm font-medium">{t('walk_in_heading')}</h2>
      <div className="space-y-3 rounded-md border bg-card px-4 py-3 text-sm">
        {offer
          ? (
              <p className="flex items-baseline justify-between gap-3">
                <span>
                  {offer.label}
                  <span className="ml-2 text-muted-foreground">{t('nights', { count: offer.nights })}</span>
                </span>
                <span className="num font-medium">{formatMoney(offer.totalMinor, props.currency, locale)}</span>
              </p>
            )
          : <p className="text-muted-foreground">{t('walk_in_choose_offer')}</p>}
        {!guest && <p className="text-muted-foreground">{t('walk_in_choose_guest')}</p>}
        <p className="text-xs text-muted-foreground">{t('walk_in_note')}</p>
        <Button type="button" className="w-full" disabled={!ready} onClick={() => void start()}>{t('walk_in_continue')}</Button>
        {loadError && <p role="alert" className="text-sm text-destructive">{t('error_rooms')}</p>}
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && offer && stay && guest && (
            <CheckInForm
              key={rooms === null ? 'loading' : 'loaded'}
              title={t('walk_in_title', { guest: guest.name })}
              description={t('walk_in_description')}
              rooms={rooms}
              guest={{ id: guest.id, name: guest.name, nationality: guest.nationality, href: `/dashboard/guests/${guest.id}` }}
              propertySlug={props.property.propertySlug}
              can={props.tools.can}
              requestUpload={props.tools.requestUpload}
              savedScans={props.tools.savedScans}
              cardHref={null}
              lookupVehicles={props.lookupVehicles}
              submit={fields => props.tools.walkIn({
                ...props.property,
                input: { guestId: guest.id, roomTypeId: offer.roomTypeId, ratePlanId: offer.ratePlanId, departure: stay.departure, adults: stay.adults, children: stay.children, ...fields },
                idempotencyKey: key,
              })}
              onDone={(data) => {
                setOpen(false);
                props.onDone(data as { id: string; confirmationNo: string; roomNumber: string });
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}
