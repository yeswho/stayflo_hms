import type { LucideIcon } from 'lucide-react';
import type { VenueCategory } from '../model';
import type { EquipmentView } from '../queries';
import { LayoutGrid, Presentation, Trees, Users, UtensilsCrossed } from 'lucide-react';
import { useTranslations } from 'next-intl';

// Shared by the venue screens (Settings → Venues), kept out of the component files for fast refresh.

export const CATEGORY_ICON: Record<VenueCategory, LucideIcon> = {
  banquet_hall: UtensilsCrossed,
  conference_hall: Presentation,
  meeting_room: Users,
  outdoor: Trees,
  other: LayoutGrid,
};

/** An item's name in the reader's language: a suggested item by its key, one typed in as typed. */
export function useItemName() {
  const t = useTranslations('Venues');
  return (item: Pick<EquipmentView, 'preset' | 'name'>) => (item.preset ? t(`equip_${item.preset}`) : item.name ?? '');
}

/** Where a value sits in a suggested order; anything not suggested goes last. */
export const rank = <T>(order: readonly T[], value: T) => {
  const at = order.indexOf(value);
  return at === -1 ? order.length : at;
};
