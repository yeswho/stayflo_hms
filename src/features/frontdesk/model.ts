import { z } from 'zod';
import { VehicleList } from '@/utils/vehicles';

// Front desk inputs (PRD FR-8.2–8.5). Shared by the services, the actions and the check-in forms, so no
// server-only imports here.

/** Text the guest gives at the desk: trimmed, and empty means "not given". */
// `null` too: staff forms send the browser's parsed values, which the action parses again
const optionalText = (max: number) => z.string().trim().max(max).transform(value => (value === '' ? null : value)).nullable();

/** The most ID scans one registration keeps (front and back of two documents). */
export const MAX_ID_SCANS = 4;

/** What the guest fills in on the registration card, and the ID scans uploaded for it (FR-8.2). */
const RegistrationFields = {
  purposeOfVisit: optionalText(100),
  arrivedFrom: optionalText(100),
  nextDestination: optionalText(100),
  /** The guest has signed the printed registration card. */
  cardSigned: z.boolean(),
  idScanKeys: z.array(z.string().max(300)).max(MAX_ID_SCANS),
  /**
   * Passport and visa numbers for a foreign guest, written to the guest profile (`guest.pii.read`). Absent
   * when the user can't see them or left them alone; empty clears nothing.
   */
  passportNo: optionalText(50).optional(),
  visaNo: optionalText(50).optional(),
  /** Check in to a room that isn't clean or inspected, or is out of service, with the reason (`hk.update_status`). */
  roomNotReady: z.object({ reason: z.string().trim().min(3).max(500) }).nullable(),
  /** The stay's vehicles (FR-26.1), replacing those on file; absent leaves them as they are. */
  vehicles: VehicleList.optional(),
};
export type RegistrationData = z.output<z.ZodObject<typeof RegistrationFields>>;

/** The check-in form's own fields, checked in the browser before either action (check-in, walk-in) runs. */
export const CheckInFieldsInput = z.object({ roomId: z.uuid(), ...RegistrationFields });
export type CheckInFields = z.output<typeof CheckInFieldsInput>;

/** Check a confirmed arrival of the business date in; `roomId` null keeps the assigned room. */
export const CheckInInput = z.object({
  reservationId: z.uuid(),
  version: z.number().int().min(1),
  roomId: z.uuid().nullable(),
  ...RegistrationFields,
});
export type CheckInData = z.output<typeof CheckInInput>;

/**
 * A walk-in (FR-8.3): a booking from the business date at the plan's price, paid at the desk (guarantee
 * none), checked in to `roomId` in the same transaction.
 */
export const WalkInInput = z.object({
  guestId: z.uuid(),
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  departure: z.iso.date(),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  roomId: z.uuid(),
  ...RegistrationFields,
});
export type WalkInData = z.output<typeof WalkInInput>;

/** Check a guest out (FR-8.4). Leaving a balance needs `folio.settle_with_balance`. */
export const CheckOutInput = z.object({
  reservationId: z.uuid(),
  version: z.number().int().min(1),
  settleWithBalance: z.boolean(),
});
export type CheckOutData = z.output<typeof CheckOutInput>;

/**
 * Complete a registration after check-in: what the guest declared, the card signed later, and ID scans
 * uploaded later (added to those on file, up to the maximum). A signature, once recorded, stays.
 */
export const UpdateRegistrationInput = z.object({
  reservationId: z.uuid(),
  purposeOfVisit: optionalText(100),
  arrivedFrom: optionalText(100),
  nextDestination: optionalText(100),
  /** Record the signature now; ignored when the card is already signed. */
  cardSigned: z.boolean(),
  addIdScanKeys: z.array(z.string().max(300)).max(MAX_ID_SCANS),
});
export type UpdateRegistrationData = z.output<typeof UpdateRegistrationInput>;

/** Ask where to upload one ID scan. */
export const IdScanUploadInput = z.object({ contentType: z.string().max(100), bytes: z.number().int().min(1) });

/** Open an ID scan of a registration (`guest.pii.read`, audited). */
export const OpenIdScanInput = z.object({ reservationId: z.uuid(), key: z.string().max(300) });
export type OpenIdScanData = z.output<typeof OpenIdScanInput>;
