'use client';

import type { GuestIdScanActions, GuestLookup, OrgAction } from './types';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { GuestForm } from './GuestForm';
import { GuestPicker } from './GuestPicker';

/** What it takes to create a guest on the spot (the host checks `guest.manage`). */
export type GuestCreation = {
  createGuest: OrgAction;
  revealGuestPii: OrgAction;
  guestIdScans?: GuestIdScanActions;
  canSeePii: boolean;
  /** The property's country: local guest phone numbers get its code (Unit 8.1). */
  country: string;
};

/**
 * Finds a guest, or creates one without leaving the page: the search's text starts the new guest's name, and
 * the saved guest is chosen at once. Without `creation` it is only the search.
 */
export function FindOrCreateGuest(props: {
  id: string;
  label: string;
  lookup: GuestLookup;
  creation: GuestCreation | null;
  /** Says where the new guest goes, under the sheet's title. */
  createDescription: string;
  onSelect: (guest: { id: string; name: string }) => void;
}) {
  const t = useTranslations('Guests');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<{ key: string; name: string } | null>(null);
  const { creation } = props;

  return (
    // The button sits beside the search, so the open suggestion list never covers it
    <div className="flex items-start gap-2">
      <GuestPicker
        id={props.id}
        className="min-w-0 flex-1"
        label={props.label}
        lookup={props.lookup}
        onQueryChange={setQuery}
        onSelect={g => props.onSelect({ id: g.id, name: `${g.firstName} ${g.lastName ?? ''}`.trim() })}
      />
      {creation && (
        <>
          <Button type="button" variant="outline" className="shrink-0" onClick={() => setCreating({ key: crypto.randomUUID(), name: query })}>
            {t('new_guest')}
          </Button>
          <Sheet open={creating !== null} onOpenChange={open => !open && setCreating(null)}>
            <SheetContent
              className="
                w-full gap-0
                sm:max-w-md
              "
              // The sheet renders in a portal, but React still bubbles its submit to any form around the search
              onSubmit={event => event.stopPropagation()}
            >
              <SheetHeader className="px-5 pt-5 pb-4">
                <SheetTitle>{t('new_guest')}</SheetTitle>
                <SheetDescription>{props.createDescription}</SheetDescription>
              </SheetHeader>
              {creating && (
                <GuestForm
                  canSeePii={creation.canSeePii}
                  submit={creation.createGuest}
                  reveal={creation.revealGuestPii}
                  idScans={creation.guestIdScans}
                  submissionKey={creating.key}
                  phoneCountry={creation.country}
                  initialName={creating.name}
                  onSaved={({ id }, values) => {
                    setCreating(null);
                    props.onSelect({ id, name: `${values.firstName} ${values.lastName}`.trim() });
                  }}
                />
              )}
            </SheetContent>
          </Sheet>
        </>
      )}
    </div>
  );
}
