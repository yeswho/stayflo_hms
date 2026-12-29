import * as z from 'zod';
import { daysBetween } from '@/utils/BusinessDate';

// Partner portal inputs (Unit 12.2, FR-24.2). Staff invite a company account's people and choose its
// negotiated plans; partners book and cancel for their own account.

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/** Longest stay the portal books, as the staff availability search allows. */
const MAX_PORTAL_NIGHTS = 30;

/** Invite someone at a company account to its portal, by the address they will sign in with. */
export const InvitePartnerInput = z.object({
  companyAccountId: z.uuid(),
  email: z.email().max(200).transform(email => email.toLowerCase()),
  name: z.string().trim().min(1).max(120),
});
export type InvitePartnerData = z.output<typeof InvitePartnerInput>;

/** End someone's access to the portal. */
export const RevokePartnerInput = z.object({ memberId: z.uuid() });
export type RevokePartnerData = z.output<typeof RevokePartnerInput>;

/** The plans an account may book in its portal: the whole list, replacing the one before. */
export const SetAccountPlansInput = z.object({
  companyAccountId: z.uuid(),
  ratePlanIds: z.array(z.uuid()).max(50).refine(ids => new Set(ids).size === ids.length, 'Each plan once'),
});
export type SetAccountPlansData = z.output<typeof SetAccountPlansInput>;

const stay = {
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.coerce.number().int().min(1).max(20),
  children: z.coerce.number().int().min(0).max(20),
};

function stayDates(value: { arrival: string; departure: string }, ctx: z.RefinementCtx) {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
  } else if (daysBetween(value.arrival, value.departure) > MAX_PORTAL_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: `At most ${MAX_PORTAL_NIGHTS} nights` });
  }
}

/** The portal's search, from its URL. */
export const PortalSearchInput = z.object(stay).superRefine(stayDates);
export type PortalSearch = z.output<typeof PortalSearchInput>;

/** A booking for one of the account's guests, on one of its plans. */
export const PortalBookInput = z.object({
  ...stay,
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.preprocess(blankToNull, z.email().max(200).nullable()),
  phone: z.preprocess(blankToNull, z.string().trim().regex(/^\+?[\d\s-]{6,20}$/).nullable()),
  /** The agency's own reference (voucher or file number), printed with the special requests. */
  reference: z.preprocess(blankToNull, z.string().trim().max(40).nullable()),
  requests: z.preprocess(blankToNull, z.string().trim().max(500).nullable()),
}).superRefine(stayDates);
export type PortalBookData = z.output<typeof PortalBookInput>;

/** Cancel one of the account's bookings, at the version the partner saw. */
export const PortalCancelInput = z.object({ reservationId: z.uuid(), version: z.number().int().min(1) });
export type PortalCancelData = z.output<typeof PortalCancelInput>;
