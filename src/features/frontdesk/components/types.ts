import type { ActionCall, ActionResult } from '@/server/action';

export type PropertyRef = { propertySlug: string; propertyId: string };

export type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/** A room the guest could check in to, with what holds it (the reservation feature's room choices). */
export type RoomOption = {
  id: string;
  number: string;
  floor: string | null;
  hkStatus: 'clean' | 'dirty' | 'inspected' | 'pickup';
  state: 'free' | 'current' | 'occupied' | 'out_of_order';
  outOfService: boolean;
  holders: string[];
};

/** Asks where to upload one ID scan (null: uploads are off, or the file isn't allowed). */
export type RequestUpload = (propertySlug: string, input: { contentType: string; bytes: number }) => Promise<{ key: string; url: string } | null>;

/**
 * The guest profile's saved ID scans, shown at check-in so staff don't scan the same document twice: `list`
 * returns their references, `open` signs a link to one (audited as `guest.id_scan_viewed`). Null without
 * `guest.pii.read`.
 */
export type SavedScans = {
  list: (guestId: string) => Promise<string[]>;
  open: (call: { input: { id: string; key: string } }) => Promise<ActionResult<unknown>>;
};

/** A country's name in the UI language (ISO 3166-1 alpha-2 in, as the guest profile shows it); the code if unknown. */
export function countryName(code: string, locale: string) {
  try {
    return new Intl.DisplayNames([locale, 'en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
