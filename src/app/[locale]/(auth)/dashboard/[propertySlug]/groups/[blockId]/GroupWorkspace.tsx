'use client';

import type { GuestCreation } from '@/features/guests/components/FindOrCreateGuest';
import type { GuestLookup } from '@/features/guests/components/types';
import { useTranslations } from 'next-intl';
import { FindOrCreateGuest } from '@/features/guests/components/FindOrCreateGuest';
import { GroupBlockView } from '@/features/reservations/components/GroupBlockView';

/**
 * The group page (Unit 12.1): the block comes from reservations and the guest search from guests, which is
 * why the two meet at the route (features reach each other only through server-side APIs). With
 * `guest.manage`, a guest who isn't on file yet is created right in the add-guest panel.
 */
export function GroupWorkspace(props: Omit<Parameters<typeof GroupBlockView>[0], 'guestPicker'> & { lookupGuests: GuestLookup; newGuest: GuestCreation | null }) {
  const t = useTranslations('Groups');
  const { lookupGuests, newGuest, ...view } = props;

  return (
    <GroupBlockView
      {...view}
      guestPicker={onSelect => (
        <FindOrCreateGuest
          id="group-guest"
          label={t('find_guest')}
          lookup={lookupGuests}
          creation={newGuest}
          createDescription={t('new_guest_description')}
          onSelect={onSelect}
        />
      )}
    />
  );
}
