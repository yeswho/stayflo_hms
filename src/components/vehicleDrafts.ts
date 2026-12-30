import type { VehicleKind } from '@/utils/vehicles';
import { useTranslations } from 'next-intl';
import { MAX_VEHICLES } from '@/utils/vehicles';

// Vehicle details in forms (Unit 14.1, FR-26.1): the draft shape and the field messages, kept out of the
// component file so fast refresh keeps working.

/** A vehicle as the form holds it: every field a string, an empty note meaning none. */
export type VehicleDraft = { plate: string; kind: VehicleKind; note: string };

export const toDrafts = (vehicles: { plate: string; kind: VehicleKind; note: string | null }[]): VehicleDraft[] =>
  vehicles.map(v => ({ plate: v.plate, kind: v.kind, note: v.note ?? '' }));

/**
 * Messages for the vehicle fields, for the host form's `explain`: undefined for a field that isn't a
 * vehicle's, so the host's own rules (or "Check this field.") apply.
 */
export function useVehicleMessages() {
  const t = useTranslations('Vehicles');
  return (field: string, reason: string | undefined): string | undefined => {
    if (/^vehicles\.\d+\.plate$/.test(field)) {
      return t('error_plate');
    }
    if (/^vehicles\.\d+\.note$/.test(field)) {
      return t('error_note');
    }
    if (field === 'vehicles') {
      return reason === 'too_many' ? t('error_too_many', { max: MAX_VEHICLES }) : reason === 'duplicate' ? t('error_plate') : t('error_list');
    }
    return undefined;
  };
}
