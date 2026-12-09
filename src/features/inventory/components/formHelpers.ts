// Plain helpers for the inventory components (kept out of component files for fast refresh).

import type { InventoryNight } from './types';

export { describedBy, selectClass } from '@/components/form/fieldProps';

/** "balcony, mountain view" → ['balcony', 'mountain view']. */
export const splitFeatures = (text: string) => text.split(',').map(f => f.trim()).filter(Boolean);

/**
 * What a cell says: rooms left to sell without overbooking, the overbooking allowance on top, and whether
 * nothing at all can be sold any more (the one state shown in colour). Rooms left goes negative once
 * overbooked rooms are sold.
 */
export function describeNight(night: InventoryNight) {
  const left = night.physical - night.outOfOrder - night.sold;
  return {
    left,
    allowance: night.allowance,
    soldOut: night.physical > 0 && left + night.allowance <= 0,
  };
}
