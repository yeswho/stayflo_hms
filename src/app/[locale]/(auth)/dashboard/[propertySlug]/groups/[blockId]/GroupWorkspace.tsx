'use client';

import type { GuestLookup } from '@/features/guests/components/types';
import { useTranslations } from 'next-intl';
import { GuestPicker } from '@/features/guests/components/GuestPicker';
import { GroupBlockView } from '@/features/reservations/components/GroupBlockView';

/**
 * The group page (Unit 12.1): the block comes from reservations and the guest search from guests, which is
 * why the two meet at the route (features reach each other only through server-side APIs).
 */
export function GroupWorkspace(props: Omit<Parameters<typeof GroupBlockView>[0], 'guestPicker'> & { lookupGuests: GuestLookup }) {
  const t = useTranslations('Groups');
  const { lookupGuests, ...view } = props;

  return (
    <GroupBlockView
      {...view}
      guestPicker={onSelect => (
        <GuestPicker
          id="group-guest"
          label={t('find_guest')}
          lookup={lookupGuests}
          onSelect={g => onSelect({ id: g.id, name: `${g.firstName} ${g.lastName ?? ''}`.trim() })}
        />
      )}
    />
  );
}
