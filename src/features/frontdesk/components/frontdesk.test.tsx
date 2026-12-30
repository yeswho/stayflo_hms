import type { RoomOption } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FrontDeskActions } from './FrontDeskActions';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const property = { propertySlug: 'pokhara', propertyId: ID(9) };
const rooms: RoomOption[] = [
  { id: ID(1), number: '101', floor: '1', hkStatus: 'dirty', state: 'current', outOfService: false, holders: [] },
  { id: ID(2), number: '102', floor: '1', hkStatus: 'clean', state: 'free', outOfService: false, holders: [] },
  { id: ID(3), number: '103', floor: '1', hkStatus: 'inspected', state: 'occupied', outOfService: false, holders: ['POK-100007'] },
];
const stay = { id: ID(4), version: 2, confirmationNo: 'POK-100001', status: 'confirmed', arrival: '2026-12-07', departure: '2026-12-09', guest: { id: ID(5), name: 'Asha Gurung', nationality: 'GB' } };

async function renderDesk(extra: { stay?: object; can?: object; checkIn?: unknown; checkOut?: unknown; businessDate?: string; requestUpload?: unknown; savedScans?: unknown } = {}) {
  const actions = {
    checkIn: extra.checkIn ?? vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 3, roomNumber: '102' } }),
    checkOut: extra.checkOut ?? vi.fn().mockResolvedValue({ ok: true, data: { id: ID(4), version: 4, early: false } }),
  };
  await render(wrap(
    <FrontDeskActions
      stay={{ ...stay, ...extra.stay }}
      property={property}
      businessDate={extra.businessDate ?? '2026-12-07'}
      calendar="nepal"
      can={{ checkIn: true, checkOut: true, overrideRoom: false, pii: true, settleWithBalance: false, ...extra.can }}
      rooms={rooms}
      actions={actions as never}
      requestUpload={(extra.requestUpload ?? null) as never}
      savedScans={(extra.savedScans ?? null) as never}
    />,
  ));
  return actions as { checkIn: ReturnType<typeof vi.fn>; checkOut: ReturnType<typeof vi.fn> };
}

describe('FrontDeskActions (Unit 2.7)', () => {
  it('shows the ID scans already on the guest\'s profile and opens one through the audited action', async () => {
    const savedScans = {
      list: vi.fn().mockResolvedValue(['org/o/id_scan/a.jpg', 'org/o/id_scan/b.jpg']),
      open: vi.fn().mockResolvedValue({ ok: true, data: { url: 'https://files.test/a' } }),
    };
    const tab = { opener: {}, location: { href: '' }, close: vi.fn() };
    const popup = vi.spyOn(window, 'open').mockReturnValue(tab as never);
    await renderDesk({ savedScans });
    await page.getByRole('button', { name: 'Check in' }).click();

    await expect.element(page.getByText(/Saved on the guest's profile: 2 scans/)).toBeVisible();
    expect(savedScans.list).toHaveBeenCalledWith(ID(5));

    await page.getByRole('button', { name: 'Scan 1' }).click();

    await vi.waitFor(() => expect(tab.location.href).toBe('https://files.test/a'));

    expect(savedScans.open).toHaveBeenCalledWith({ input: { id: ID(5), key: 'org/o/id_scan/a.jpg' } });

    popup.mockRestore();
  });

  it('looks the saved scans up once, even when the page re-renders with the same lookups', async () => {
    const list = vi.fn().mockResolvedValue([]);
    const open = vi.fn();
    const desk = (savedScans: object) => wrap(
      <FrontDeskActions
        stay={stay}
        property={property}
        businessDate="2026-12-07"
        calendar="nepal"
        can={{ checkIn: true, checkOut: true, overrideRoom: false, pii: true, settleWithBalance: false }}
        rooms={rooms}
        actions={{ checkIn: vi.fn(), checkOut: vi.fn() } as never}
        requestUpload={null}
        savedScans={savedScans as never}
      />,
    );
    const screen = await render(desk({ list, open }));
    await page.getByRole('button', { name: 'Check in' }).click();
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1));

    // A server re-render hands down a new object around the same server functions
    await screen.rerender(desk({ list, open }));
    await screen.rerender(desk({ list, open }));

    expect(list).toHaveBeenCalledTimes(1);
  });

  it('checks today\'s arrival in to a clean room with the registration details', async () => {
    const actions = await renderDesk();
    await page.getByRole('button', { name: 'Check in' }).click();

    // The assigned room is dirty: without the override permission, only another room will do
    await expect.element(page.getByText('Room 101 is Dirty, not ready for a guest.')).toBeVisible();
    await expect.element(page.getByText(/Only a front office manager/)).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Check in to room 101' })).toBeDisabled();
    await expect.element(page.getByRole('radio', { name: /103/ })).toBeDisabled();

    await page.getByRole('radio', { name: /102/ }).click();
    await page.getByLabelText('Purpose of visit').fill('Trekking');
    await page.getByLabelText('Arrived from').fill('Kathmandu');
    // A foreign guest, and a user who may see passport numbers
    await page.getByLabelText('Passport number').fill('N1234567');
    await page.getByRole('checkbox', { name: /signed the registration card/ }).click();
    await page.getByRole('button', { name: 'Check in to room 102' }).click();

    await vi.waitFor(() => expect(actions.checkIn).toHaveBeenCalledWith(expect.objectContaining({
      input: {
        reservationId: ID(4),
        version: 2,
        roomId: ID(2),
        purposeOfVisit: 'Trekking',
        arrivedFrom: 'Kathmandu',
        nextDestination: null,
        cardSigned: true,
        idScanKeys: [],
        roomNotReady: null,
        vehicles: [],
        passportNo: 'N1234567',
      },
    })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Checked in to room 102.');
    expect(router.refresh).toHaveBeenCalled();
  });

  it('warns that ID scans can\'t be uploaded while S3 isn\'t connected, and offers the upload once it is', async () => {
    await renderDesk();
    await page.getByRole('button', { name: 'Check in' }).click();

    await expect.element(page.getByRole('note')).toHaveTextContent('File storage isn\'t set up, so ID scans can\'t be uploaded');
    expect(page.getByLabelText('Add a scan or photo').elements()).toHaveLength(0);
  });

  it('offers the ID scan upload, with no warning, when S3 is connected', async () => {
    await renderDesk({ requestUpload: vi.fn() });
    await page.getByRole('button', { name: 'Check in' }).click();

    await expect.element(page.getByLabelText('Add a scan or photo')).toBeVisible();
    expect(page.getByRole('note').elements()).toHaveLength(0);
  });

  it('lets a manager check in to a room that isn\'t ready, with a reason', async () => {
    const actions = await renderDesk({ can: { overrideRoom: true }, stay: { guest: { ...stay.guest, nationality: 'NP' } } });
    await page.getByRole('button', { name: 'Check in' }).click();

    // A Nepali guest has no passport or visa to record
    await expect.element(page.getByLabelText('Passport number')).not.toBeInTheDocument();

    await page.getByRole('checkbox', { name: 'Check in anyway' }).click();
    await page.getByRole('button', { name: 'Check in to room 101' }).click();

    await expect.element(page.getByText('Give a reason of at least 3 characters.')).toBeVisible();
    expect(actions.checkIn).not.toHaveBeenCalled();

    await page.getByLabelText(/Why/).fill('Guest accepts, cleaning now');
    await page.getByRole('button', { name: 'Check in to room 101' }).click();

    await vi.waitFor(() => expect(actions.checkIn).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ roomId: ID(1), roomNotReady: { reason: 'Guest accepts, cleaning now' } }),
    })));
  });

  it('explains a refused check-in and keeps the sheet open', async () => {
    await renderDesk({ checkIn: vi.fn().mockResolvedValue({ ok: false, error: { code: 'ROOM_CONFLICT', message: 'x', fieldErrors: { roomId: ['occupied'], holders: ['POK-100009'] } } }) });
    await page.getByRole('button', { name: 'Check in' }).click();
    await page.getByRole('radio', { name: /102/ }).click();
    await page.getByRole('button', { name: 'Check in to room 102' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('That room was taken (POK-100009) since this list was loaded. Choose another.');
    await expect.element(page.getByRole('button', { name: 'Check in to room 102' })).toBeVisible();
  });

  it('offers check-in only on the arrival day, and check-out only to a guest in the house', async () => {
    await renderDesk({ businessDate: '2026-12-06' });

    await expect.element(page.getByRole('link', { name: 'Registration card' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Check in' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Check out' })).not.toBeInTheDocument();
  });

  it('checks out early, saying which nights go back on sale', async () => {
    const actions = await renderDesk({ stay: { status: 'checked_in', departure: '2026-12-10' }, businessDate: '2026-12-08' });
    await page.getByRole('button', { name: 'Check out' }).click();

    await expect.element(page.getByText('Leaving 2 nights early: the nights from 8 Dec 2026 go back on sale.')).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();

    await vi.waitFor(() => expect(actions.checkOut).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(4), version: 2, settleWithBalance: false } })));

    await expect.element(page.getByRole('status')).toHaveTextContent('Checked out.');
  });

  it('refuses check-out with a balance, and lets a manager leave it outstanding (Unit 4.2)', async () => {
    const owes = { ok: false, error: { code: 'CONFLICT', message: 'Settle the folio before checking out.', fieldErrors: { balance: ['621.50'] } } };
    const checkOut = vi.fn().mockResolvedValueOnce(owes).mockResolvedValueOnce({ ok: true, data: { id: ID(4), version: 3, early: false } });
    await renderDesk({ stay: { status: 'checked_in', departure: '2026-12-08' }, businessDate: '2026-12-08', can: { settleWithBalance: true }, checkOut });
    await page.getByRole('button', { name: 'Check out' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Check out' }).click();

    await expect.element(sheet.getByRole('alert')).toHaveTextContent('The folio still owes 621.50. Settle it, or tick below to check out with the balance.');

    await sheet.getByLabelText('Check out with 621.50 outstanding').click();
    await sheet.getByRole('button', { name: 'Check out' }).click();

    await vi.waitFor(() => expect(checkOut).toHaveBeenLastCalledWith(expect.objectContaining({ input: { reservationId: ID(4), version: 2, settleWithBalance: true } })));
  });

  it('only explains the balance to front desk', async () => {
    const checkOut = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { balance: ['621.50'] } } });
    await renderDesk({ stay: { status: 'checked_in', departure: '2026-12-08' }, businessDate: '2026-12-08', checkOut });
    await page.getByRole('button', { name: 'Check out' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('The folio still owes 621.50. Settle it before checking out.');
    expect(page.getByRole('checkbox').elements()).toHaveLength(0);
  });
});
