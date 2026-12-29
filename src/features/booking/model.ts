import * as z from 'zod';
import { daysBetween } from '@/utils/BusinessDate';

// Booking on the hotel's website (Unit 10.3, FR-22.3): the stay a guest picked from the dates-and-prices
// page, their details, and how they pay. Shared by the checkout form and its guest action.

/** How long a website booking holds its room while the guest pays online. */
export const HOLD_MINUTES = 15;

const PAYMENT_METHODS = ['khalti', 'fonepay', 'stripe', 'razorpay', 'fake', 'hotel'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const name = z.string().trim().min(1, 'required').max(80, 'too_long');

/** Longest stay the site sells, as the dates-and-prices search (rates' `MAX_SEARCH_NIGHTS`). */
const MAX_WEB_NIGHTS = 30;

/**
 * The stay itself: the search, plus the room type and plan chosen. Kept here rather than built on the rates
 * search schema, because the client form can't import the rates feature; checkout prices it again anyway.
 */
export const BookingStayInput = z.object({
  roomTypeId: z.uuid(),
  ratePlanId: z.uuid(),
  arrival: z.iso.date(),
  departure: z.iso.date(),
  adults: z.coerce.number().int().min(1).max(20),
  children: z.coerce.number().int().min(0).max(20),
}).superRefine((value, ctx) => {
  if (value.departure <= value.arrival) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: 'After the arrival' });
  } else if (daysBetween(value.arrival, value.departure) > MAX_WEB_NIGHTS) {
    ctx.addIssue({ code: 'custom', path: ['departure'], message: `At most ${MAX_WEB_NIGHTS} nights` });
  }
});
export type BookingStay = z.output<typeof BookingStayInput>;

export const CheckoutInput = z.object({
  stay: BookingStayInput,
  firstName: name,
  lastName: name,
  email: z.string().trim().toLowerCase().pipe(z.email('email')).pipe(z.string().max(200, 'too_long')),
  phone: z.string().trim().regex(/^\+?[\d\s-]{6,20}$/, 'phone'),
  requests: z.string().trim().max(500, 'too_long').default(''),
  payment: z.enum(PAYMENT_METHODS),
  language: z.enum(['en', 'ne']),
  /** The guest accepted the plan's cancellation policy and the price. */
  accept: z.literal(true, 'accept'),
});
export type CheckoutData = z.output<typeof CheckoutInput>;

/** On the booking's own page: cancel it (`version` as shown), pay again, or ask whether it was paid. */
export const CancelBookingInput = z.object({ version: z.number().int().min(1) });
export const PayBookingInput = z.object({ payment: z.enum(['khalti', 'fonepay', 'stripe', 'razorpay', 'fake']) });
export const CheckPaymentInput = z.object({});
