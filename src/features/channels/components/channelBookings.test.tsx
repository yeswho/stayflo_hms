import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ChannelBookings } from './ChannelBookings';
import { ChannelOrigin } from './ChannelOrigin';
import { bookingQueue, reservationChannel } from './fixtures';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const all = { resolve: true, overbook: true, decline: true, contact: true, settings: true };
const actions = () => ({
  retry: vi.fn().mockResolvedValue({ ok: true, data: { status: 'needs_attention', reason: 'sold_out' } }),
  bookAs: vi.fn().mockResolvedValue({ ok: true, data: { status: 'applied', reason: null } }),
  overbook: vi.fn().mockResolvedValue({ ok: true, data: { status: 'applied', reason: null } }),
  decline: vi.fn().mockResolvedValue({ ok: true, data: { status: 'rejected', reason: 'sold_out' } }),
  reveal: vi.fn().mockResolvedValue({ ok: true, data: { firstName: 'Mira', lastName: 'Shah', email: 'mira@example.com', phone: '9812345678', country: 'NP', notes: null, card: { type: 'visa', last4: '1111' } } }),
});
const screen = (props: { can?: Partial<typeof all>; actions: ReturnType<typeof actions>; queue?: ReturnType<typeof bookingQueue> }) => render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <ChannelBookings queue={props.queue ?? bookingQueue()} property={property} timezone="Asia/Kathmandu" calendar="nepal" can={{ ...all, ...props.can }} actions={props.actions} />
  </NextIntlClientProvider>,
);

describe('OTA bookings queue (Unit 9.4)', () => {
  it('lists what waits with its reason, and the latest with links to their reservations', async () => {
    await screen({ actions: actions() });

    await expect.element(page.getByRole('heading', { name: 'Needs attention 2' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Sold out for these dates' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'The OTA room isn\'t mapped to a room type' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'PKR-26-00412' })).toHaveAttribute('href', '/dashboard/pokhara/reservations/00000000-0000-4000-8000-0000000000e1');
    await expect.element(page.getByText('Declined · by staff')).toBeVisible();
  });

  it('a retry that still doesn\'t fit says why and keeps the sheet open', async () => {
    const spies = actions();
    await screen({ actions: spies });
    await page.getByRole('button', { name: 'Resolve' }).first().click();
    await page.getByRole('button', { name: 'Try again' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Still not booked: Sold out for these dates.');
    expect(spies.retry.mock.calls[0]![0]).toMatchObject({ ...property, input: { id: '00000000-0000-4000-8000-0000000000b1' } });
  });

  it('overbooking and declining need a reason; book-as sends the chosen type and plan', async () => {
    const spies = actions();
    await screen({ actions: spies });
    await page.getByRole('button', { name: 'Resolve' }).first().click();
    await page.getByRole('button', { name: 'Overbook and book it' }).click();

    await expect.element(page.getByText('Say why, in a few words.')).toBeVisible();
    expect(spies.overbook).not.toHaveBeenCalled();

    await page.getByLabelText('Room type').selectOptions('STE · Suite');
    await page.getByRole('button', { name: 'Book it', exact: true }).click();

    await vi.waitFor(() => expect(spies.bookAs).toHaveBeenCalledOnce());

    expect(spies.bookAs.mock.calls[0]![0].input).toEqual({ id: '00000000-0000-4000-8000-0000000000b1', roomTypeId: '00000000-0000-4000-8000-0000000000a2', ratePlanId: '00000000-0000-4000-8000-0000000000d1' });
  });

  it('shows the guest\'s contact only on request, masked card included', async () => {
    const spies = actions();
    await screen({ actions: spies });
    await page.getByRole('button', { name: 'Resolve' }).first().click();
    await page.getByRole('button', { name: 'Show contact' }).click();

    await expect.element(page.getByText('mira@example.com')).toBeVisible();
    await expect.element(page.getByText('visa ending 1111')).toBeVisible();
  });

  it('hides what the user may not do', async () => {
    await screen({ actions: actions(), can: { overbook: false, decline: false, contact: false } });
    await page.getByRole('button', { name: 'Resolve' }).first().click();

    await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(page.getByRole('button', { name: 'Overbook and book it' }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: 'Decline the booking' }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: 'Show contact' }).elements()).toHaveLength(0);
  });

  it('without a channel, says how to connect one', async () => {
    await screen({ actions: actions(), queue: bookingQueue({ connected: false, attention: [], recent: [] }) });

    await expect.element(page.getByRole('link', { name: 'Connect a channel' })).toHaveAttribute('href', '/dashboard/pokhara/settings/channels');
  });

  it('on a reservation, names the OTA and its code and lists what it sent', async () => {
    const channel = reservationChannel();
    channel.revisions[0] = { ...channel.revisions[0]!, status: 'needs_attention', reason: 'sold_out' };
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ChannelOrigin channel={channel} propertySlug="pokhara" timezone="Asia/Kathmandu" canQueue />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByRole('heading', { name: 'Booked on Booking.com 4012-558-221' })).toBeVisible();
    await expect.element(page.getByRole('cell', { name: 'Needs attention Sold out for these dates' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'A change is waiting' })).toHaveAttribute('href', '/dashboard/pokhara/channel-bookings');
  });
});
