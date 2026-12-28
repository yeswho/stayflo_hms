import type { BookingEmail } from '@/features/booking';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { fill, renderBookingEmail, renderStaffAlert } from './render';

// The emails' words (Unit 10.3, ADR-032): the guest's language, the booking as their page shows it, the
// link to manage it, and nothing the hotel or guest typed reaching the HTML unescaped.

const data = (extra: Partial<BookingEmail['booking']> = {}): BookingEmail => ({
  booking: {
    reservationId: 'r1',
    version: 2,
    confirmationNo: 'FL-26-0042',
    status: 'confirmed',
    holdExpiresAt: null,
    arrival: '2027-01-05',
    departure: '2027-01-07',
    nights: 2,
    adults: 2,
    children: 1,
    roomTypeId: 'rt',
    roomName: 'Deluxe <lake> view',
    planName: 'Web rate',
    mealPlan: 'CP',
    guestName: 'Asha Gurung',
    email: 'asha@example.com',
    requests: null,
    language: 'en',
    currency: 'NPR',
    totalMinor: '1000000',
    taxInclusive: true,
    paidMinor: '1000000',
    feeMinor: null,
    policy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } },
    cancel: { feeMinor: '0', freeUntil: '2027-01-03T18:15:00.000Z', feeAfterMinor: '500000' },
    payment: null,
    payWith: [],
    checkinTime: '14:00',
    checkoutTime: '12:00',
    timezone: 'Asia/Kathmandu',
    ...extra,
  },
  hotel: { name: 'Fewa Lakeside', email: 'desk@fewa.example', phone: '+977 61 000000', siteUrl: 'https://fewa.stayflo.com' },
  link: 'https://fewa.stayflo.com/booking/r1_1_sig',
});

describe('booking emails', () => {
  it('confirms in English with the stay, the total, the free-cancellation date and the link', () => {
    const email = renderBookingEmail('booking_confirmed', data(), en.BookingEmail);

    expect(email.subject).toBe('Your booking at Fewa Lakeside is confirmed (FL-26-0042)');
    expect(email.text).toContain('Arrival: Tue, 5 Jan 2027 · check-in from 14:00');
    expect(email.text).toContain('Adults 2, children 1');
    expect(email.text).toContain('You can cancel free of charge until 4 Jan 2027');
    expect(email.text).toContain('See or cancel your booking: https://fewa.stayflo.com/booking/r1_1_sig');
    expect(email.html).toContain('Deluxe &lt;lake&gt; view');
    expect(email.html).not.toContain('<lake>');
  });

  it('writes in Nepali for a guest who booked in Nepali', () => {
    const email = renderBookingEmail('booking_confirmed', data({ language: 'ne' }), ne.BookingEmail);

    expect(email.subject).toBe('Fewa Lakeside मा तपाईंको बुकिङ पक्का भयो (FL-26-0042)');
    expect(email.text).toContain('प्रिय Asha Gurung,');
  });

  it('says paying at the hotel when nothing was paid, and the refund on a cancellation', () => {
    expect(renderBookingEmail('booking_confirmed', data({ paidMinor: '0' }), en.BookingEmail).text).toContain('You pay at the hotel.');

    const cancelled = renderBookingEmail('booking_cancelled', data({ status: 'cancelled', feeMinor: '500000', cancel: null }), en.BookingEmail);

    expect(cancelled.text).toContain('What you paid beyond the cancellation fee goes back');
    expect(cancelled.text).not.toContain('See or cancel');
  });

  it('alerts staff with the amount to refund', () => {
    const alert = renderStaffAlert('booking_payment_unmatched', { hotel: 'Fewa Lakeside', since: '2027-01-01T00:00:00Z', detail: { confirmationNo: 'FL-1', amount: '100.50', currency: 'NPR' } }, en.StaffAlertEmail);

    expect(alert.subject).toBe('Fewa Lakeside: refund a website payment (FL-1)');
    expect(alert.text).toContain('refund NPR 100.50 to the guest by hand');
  });

  it('fills only the placeholders it is given', () => {
    expect(fill('{a} and {b}', { a: 1 })).toBe('1 and {b}');
  });
});
