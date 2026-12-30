import type { BookingOffer, BookingStay, ReservationDetail } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { BookingForm } from './BookingForm';
import { GuestStays } from './GuestStays';
import { ReservationActions } from './ReservationActions';
import { ReservationView } from './ReservationView';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const offer: BookingOffer = {
  roomType: { id: ID(1), code: 'DLX', name: 'Deluxe' },
  plan: { id: ID(2), code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false },
  nights: 2,
  totalMinor: 21_900_00n,
};
const stay: BookingStay = { arrival: '2026-12-07', departure: '2026-12-09', adults: 2, children: 1 };
const property = { propertySlug: 'pokhara', propertyId: ID(9) };

const renderForm = async (extra: Partial<Parameters<typeof BookingForm>[0]> = {}) => {
  const props = {
    property,
    offer,
    stay,
    guest: { id: ID(3), name: 'Asha Gurung' },
    currency: 'NPR',
    calendar: 'nepal' as const,
    canOverride: false,
    createReservation: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), confirmationNo: 'POK-100001' } }),
    submissionKey: 'key-1',
    onBooked: vi.fn(),
    onStale: vi.fn(),
    ...extra,
  };
  await render(wrap(<BookingForm {...props} />));
  return props;
};

describe('BookingForm', () => {
  it('says what is missing before it can book', async () => {
    await renderForm({ offer: null, stay: null, guest: null });

    await expect.element(page.getByRole('button', { name: 'Book' })).toBeDisabled();
    await expect.element(page.getByText('Search the stay and select a room type and plan.').first()).toBeVisible();
  });

  it('books what it shows, with the submission key, and hands the new reservation to the host', async () => {
    const props = await renderForm();

    await expect.element(page.getByText('2 nights · 2 adults, 1 child')).toBeVisible();
    await expect.element(page.getByText('NPR 21,900.00')).toBeVisible();
    await expect.element(page.getByRole('checkbox')).not.toBeInTheDocument();

    await page.getByLabelText('Special requests').fill('Lake view');
    await page.getByRole('button', { name: 'Book' }).click();

    await vi.waitFor(() => expect(props.onBooked).toHaveBeenCalledWith({ id: ID(4), confirmationNo: 'POK-100001' }));

    expect(props.createReservation).toHaveBeenCalledWith({
      ...property,
      idempotencyKey: 'key-1',
      input: expect.objectContaining({ guestId: ID(3), roomTypeId: ID(1), ratePlanId: ID(2), arrival: '2026-12-07', adults: 2, children: 1, source: 'phone', specialRequests: 'Lake view', override: null }),
    });
  });

  it('reports a sold-out stay and asks the host to search again', async () => {
    const props = await renderForm({
      createReservation: vi.fn().mockResolvedValue({ ok: false, error: { code: 'NO_AVAILABILITY', message: 'x', fieldErrors: { roomTypeId: ['sold_out'] } } }),
    });
    await page.getByRole('button', { name: 'Book' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Sold out for these dates.');
    expect(props.onStale).toHaveBeenCalled();
    expect(props.onBooked).not.toHaveBeenCalled();
  });

  it('overrides the nightly rate with a reason, showing the new total', async () => {
    const props = await renderForm({ canOverride: true });
    await page.getByRole('checkbox', { name: /Override the nightly rate/ }).click();

    await expect.element(page.getByLabelText('Nightly rate (NPR)')).toHaveValue('10950.00');

    await page.getByLabelText('Nightly rate (NPR)').fill('9000');

    await expect.element(page.getByText('NPR 18,000.00')).toBeVisible();
    await expect.element(page.getByText('Quoted total')).toBeVisible();

    await page.getByRole('button', { name: 'Book' }).click();

    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();
    expect(props.createReservation).not.toHaveBeenCalled();

    await page.getByLabelText('Reason', { exact: true }).fill('Long-stay guest');
    await page.getByRole('button', { name: 'Book' }).click();

    await vi.waitFor(() => expect(props.createReservation).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ override: { amount: '9000', reason: 'Long-stay guest' } }),
    })));
  });
});

const reservation: NonNullable<ReservationDetail> = {
  id: ID(4),
  confirmationNo: 'POK-100001',
  status: 'confirmed',
  arrival: '2026-12-07',
  departure: '2026-12-09',
  adults: 2,
  children: 0,
  source: 'phone',
  guarantee: 'card',
  specialRequests: 'Lake view',
  rateOverrideReason: 'Long-stay guest',
  bookedOn: '2026-12-06',
  guest: { id: ID(3), firstName: 'Asha', lastName: 'Gurung', phone: '+9779801234567', email: null, vip: true, nationality: 'NP' },
  roomType: { code: 'DLX', name: 'Deluxe' },
  ratePlan: { code: 'BAR', name: 'Best available', mealPlan: 'CP', taxInclusive: false },
  currency: 'NPR',
  nights: [{ night: '2026-12-07', amount: '9000.00', quoted: '10500.00' }, { night: '2026-12-08', amount: '9000.00', quoted: null }],
  total: '18000.00',
  version: 1,
  roomTypeId: ID(1),
  ratePlanId: ID(2),
  cancelReason: null,
  endedOn: null,
  fee: null,
  timezone: 'Asia/Kathmandu',
  rooms: [],
  group: null,
  vehicles: [],
  cancellation: { policy: { type: 'free_until', before: { value: 1, unit: 'days' } }, fee: '0.00', free: true, freeUntil: '2026-12-05T18:15:00.000Z', noShowFee: '9000.00' },
};

describe('ReservationView and GuestStays', () => {
  it('shows the stay, the guest, the night snapshot with overrides marked in words', async () => {
    await render(wrap(<ReservationView reservation={reservation} calendar="nepal" />));

    await expect.element(page.getByText('Confirmed')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Asha Gurung' })).toHaveAttribute('href', `/dashboard/guests/${ID(3)}`);
    await expect.element(page.getByText('+977 980-123 4567')).toBeVisible();
    await expect.element(page.getByText('quoted NPR 10,500.00')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Total/ })).toHaveTextContent('NPR 18,000.00');
    await expect.element(page.getByText('Rate overridden: Long-stay guest')).toBeVisible();
  });

  it('lists a guest\'s stays, linking only those the viewer may open', async () => {
    const base = { propertyName: 'Pokhara', propertySlug: 'pokhara', departure: '2026-12-09', status: 'confirmed', roomTypeCode: 'DLX' };
    await render(wrap(<GuestStays stays={[{ ...base, id: ID(4), confirmationNo: 'POK-100001', arrival: '2026-12-07', canOpen: true }, { ...base, id: ID(5), confirmationNo: 'KTM-100003', arrival: '2026-11-01', canOpen: false }]} />));

    await expect.element(page.getByRole('link', { name: 'POK-100001' })).toHaveAttribute('href', `/dashboard/pokhara/reservations/${ID(4)}`);
    await expect.element(page.getByText('KTM-100003')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'KTM-100003' })).not.toBeInTheDocument();
  });

  it('says when there are no stays', async () => {
    await render(wrap(<GuestStays stays={[]} />));

    await expect.element(page.getByText('No reservations at your properties yet.')).toBeVisible();
  });
});

describe('ReservationActions', () => {
  const choices = { roomTypes: [{ id: ID(1), code: 'DLX', name: 'Deluxe' }, { id: ID(6), code: 'STE', name: 'Suite' }], ratePlans: [{ id: ID(2), code: 'BAR', name: 'Best available' }] };
  const renderActions = async (extra: { can?: object; actions?: object; reservation?: object; businessDate?: string } = {}) => {
    const actions = {
      modify: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 2, changed: true } }),
      cancel: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), feeMinor: '0' } }),
      noShow: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), feeMinor: '900000' } }),
      changeDeparture: vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 4, changed: true } }),
      preview: vi.fn().mockResolvedValue({
        ok: true,
        changed: true,
        nights: [{ night: '2026-12-07', before: '9000.00', after: '9000.00' }, { night: '2026-12-08', before: '9000.00', after: '9000.00' }, { night: '2026-12-09', before: null, after: '10000.00' }],
        totalBefore: '18000.00',
        totalAfter: '28000.00',
      }),
      previewDeparture: vi.fn().mockResolvedValue({
        ok: true,
        direction: 'later',
        current: '9000.00',
        nights: [{ night: '2026-12-09', amount: '9000.00' }, { night: '2026-12-10', amount: '9000.00' }],
        totalBefore: '18000.00',
        totalAfter: '36000.00',
        totalKept: '36000.00',
        unpriced: [],
      }),
      ...extra.actions,
    };
    await render(wrap(
      <ReservationActions
        reservation={{ ...reservation, ...extra.reservation }}
        property={property}
        businessDate={extra.businessDate ?? '2026-12-05'}
        choices={choices}
        can={{ modify: true, cancel: true, noShow: true, override: false, ...extra.can }}
        actions={actions}
      />,
    ));
    return actions;
  };

  it('reviews the new prices before saving a modification, with the version it was opened at', async () => {
    const actions = await renderActions();

    await expect.element(page.getByRole('button', { name: 'Mark no-show' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Modify' }).click();

    await expect.element(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();

    await page.getByLabelText('Departure').fill('2026-12-10');
    await page.getByRole('button', { name: 'Review' }).click();

    await expect.element(page.getByRole('row', { name: /Total/ })).toHaveTextContent('NPR 18,000.00NPR 28,000.00');
    await expect.element(page.getByRole('row', { name: /9 Dec 2026/ })).toHaveTextContent('NewNPR 10,000.00');
    expect(actions.preview).toHaveBeenCalledWith('pokhara', expect.objectContaining({ id: ID(4), version: 1, departure: '2026-12-10' }));

    await page.getByRole('button', { name: 'Save changes' }).click();

    await vi.waitFor(() => expect(actions.modify).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ version: 1, departure: '2026-12-10', roomTypeId: ID(1) }),
    })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Reservation updated.');
  });

  it('clears the review when a field changes, and explains a stale version', async () => {
    const actions = await renderActions({ actions: { preview: vi.fn().mockResolvedValue({ ok: false, code: 'VERSION_CONFLICT', fieldErrors: {} }) } });
    await page.getByRole('button', { name: 'Modify' }).click();
    await page.getByRole('button', { name: 'Review' }).click();

    await expect.element(page.getByText(/Someone changed this reservation/)).toBeVisible();

    await page.getByLabelText('Adults').fill('3');

    await expect.element(page.getByText(/Someone changed this reservation/)).not.toBeInTheDocument();
    expect(actions.modify).not.toHaveBeenCalled();
  });

  it('cancels with a reason, showing the policy and fee', async () => {
    const actions = await renderActions({ reservation: { cancellation: { ...reservation.cancellation, free: false, fee: '9000.00' } } });
    await page.getByRole('button', { name: 'Cancel reservation' }).click();

    await expect.element(page.getByText(/Free cancellation ended/)).toBeVisible();
    await expect.element(page.getByRole('dialog').getByText('NPR 9,000.00')).toBeVisible();
    await expect.element(page.getByRole('checkbox', { name: /Waive the fee/ })).not.toBeInTheDocument();

    await page.getByRole('dialog').getByRole('button', { name: 'Cancel reservation' }).click();

    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();

    await page.getByLabelText('Reason for cancelling').fill('Flight cancelled');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel reservation' }).click();

    await vi.waitFor(() => expect(actions.cancel).toHaveBeenCalledWith(expect.objectContaining({
      input: { id: ID(4), version: 1, reason: 'Flight cancelled', waiveFee: false },
    })));
  });

  it('marks a no-show from the arrival day, and lets a manager waive the fee', async () => {
    const actions = await renderActions({ businessDate: '2026-12-07', can: { override: true } });
    await page.getByRole('button', { name: 'Mark no-show' }).click();
    await page.getByRole('checkbox', { name: /Waive the fee/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Mark no-show' }).click();

    await vi.waitFor(() => expect(actions.noShow).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(4), version: 1, waiveFee: true } })));
  });

  it('moves the departure of a guest in the house, and offers no booking changes once they are in', async () => {
    const actions = await renderActions({ reservation: { status: 'checked_in' }, businessDate: '2026-12-07' });

    await expect.element(page.getByRole('button', { name: 'Modify' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Cancel reservation' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Change departure' }).click();

    await expect.element(page.getByRole('button', { name: 'Save departure' })).toBeDisabled();

    await page.getByLabelText('New departure', { exact: true }).fill('2026-12-11');

    await expect.element(page.getByText('4 nights')).toBeVisible();
    await expect.element(page.getByText(/Extra nights are sold in the same room/)).toBeVisible();
    // Nothing is saved before the review
    await expect.element(page.getByRole('button', { name: 'Save departure' })).toBeDisabled();

    await page.getByRole('button', { name: 'Review' }).click();

    expect(actions.previewDeparture).toHaveBeenCalledWith('pokhara', { id: ID(4), version: 1, departure: '2026-12-11', keepRate: null });

    await expect.element(page.getByRole('table', { name: /Extra nights at the plan's price/ })).toBeVisible();
    // The plan's price is the current rate: nothing to choose
    await expect.element(page.getByRole('radio')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Save departure' }).click();

    await vi.waitFor(() => expect(actions.changeDeparture).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(4), version: 1, departure: '2026-12-11', keepRate: null } })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Departure moved to 11 Dec 2026.');
  });

  it('flags a plan price above the current rate, and lets an override keep the current rate with a reason', async () => {
    const previewDeparture = vi.fn().mockResolvedValue({
      ok: true,
      direction: 'later',
      current: '9000.00',
      nights: [{ night: '2026-12-09', amount: '10000.00' }, { night: '2026-12-10', amount: '11000.00' }],
      totalBefore: '18000.00',
      totalAfter: '39000.00',
      totalKept: '36000.00',
      unpriced: [],
    });
    const actions = await renderActions({ reservation: { status: 'checked_in' }, businessDate: '2026-12-07', can: { override: true }, actions: { previewDeparture } });
    await page.getByRole('button', { name: 'Change departure' }).click();
    await page.getByLabelText('New departure', { exact: true }).fill('2026-12-11');
    await page.getByRole('button', { name: 'Review' }).click();

    await expect.element(page.getByText(/the extra nights cost NPR 3,000\.00 more than the current rate/)).toBeVisible();
    await expect.element(page.getByRole('cell', { name: '+NPR 2,000.00' })).toBeVisible();
    await expect.element(page.getByRole('radio', { name: /Plan's price/ })).toBeChecked();

    await page.getByRole('radio', { name: /Keep the current rate of NPR 9,000\.00 a night/ }).click();
    await page.getByRole('button', { name: 'Save departure' }).click();

    // The reason is required
    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();
    expect(actions.changeDeparture).not.toHaveBeenCalled();

    await page.getByLabelText('Reason (kept in the audit log)').fill('Same rate as booked');
    await page.getByRole('button', { name: 'Save departure' }).click();

    await vi.waitFor(() => expect(actions.changeDeparture).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(4), version: 1, departure: '2026-12-11', keepRate: { reason: 'Same rate as booked' } } })));
  });

  it('can\'t save nights the plan has no price for without the override, and says what to do', async () => {
    const previewDeparture = vi.fn().mockResolvedValue({
      ok: true,
      direction: 'later',
      current: '9000.00',
      nights: [{ night: '2026-12-09', amount: '9000.00' }, { night: '2026-12-10', amount: null }],
      totalBefore: '18000.00',
      totalAfter: null,
      totalKept: '36000.00',
      unpriced: ['2026-12-10'],
    });
    await renderActions({ reservation: { status: 'checked_in' }, businessDate: '2026-12-07', actions: { previewDeparture } });
    await page.getByRole('button', { name: 'Change departure' }).click();
    await page.getByLabelText('New departure', { exact: true }).fill('2026-12-11');
    await page.getByRole('button', { name: 'Review' }).click();

    await expect.element(page.getByText('The plan has no price for 10 Dec 2026.')).toBeVisible();
    await expect.element(page.getByText(/ask a front office manager to keep the current rate/)).toBeVisible();
    await expect.element(page.getByRole('radio')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Save departure' })).toBeDisabled();
  });

  it('offers nothing for a reservation that is no longer confirmed', async () => {
    await renderActions({ reservation: { status: 'cancelled' } });

    await expect.element(page.getByRole('button', { name: 'Modify' })).not.toBeInTheDocument();
  });
});
