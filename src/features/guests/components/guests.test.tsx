import type { GuestDetail, GuestRow } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FindOrCreateGuest } from './FindOrCreateGuest';
import { GuestForm } from './GuestForm';
import { GuestPicker } from './GuestPicker';
import { GuestProfile } from './GuestProfile';
import { GuestsWorkspace } from './GuestsWorkspace';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode; className?: string }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const ASHA = '00000000-0000-4000-8000-0000000000a1';
const row = (id: string, firstName: string, lastName: string, extra: Partial<GuestRow> = {}): GuestRow =>
  ({ id, firstName, lastName, email: null, phone: null, nationality: 'NP', company: null, vip: false, createdAt: '2026-12-01T04:00:00.000Z', ...extra });
const guests = [
  row(ASHA, 'Asha', 'Gurung', { phone: '+9779801234567', vip: true }),
  row('00000000-0000-4000-8000-0000000000a2', 'Asha', 'Gurung', { email: 'asha.g@example.com' }),
];
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

describe('GuestPicker', () => {
  it('suggests guests as you type, tells namesakes apart, and picks with the keyboard', async () => {
    const lookup = vi.fn().mockResolvedValue(guests);
    const onSelect = vi.fn();
    await render(wrap(<GuestPicker id="gp" label="Find a guest" lookup={lookup} onSelect={onSelect} />));

    const box = page.getByRole('combobox', { name: 'Find a guest' });
    await box.fill('as');

    await expect.element(page.getByRole('option').first()).toHaveTextContent('Asha GurungVIP+977 980-123 4567');
    await expect.element(page.getByRole('option').nth(1)).toHaveTextContent('asha.g@example.com');
    expect(lookup).toHaveBeenLastCalledWith('as');

    await userEvent.keyboard('{ArrowDown}{ArrowDown}');

    await expect.element(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');

    await userEvent.keyboard('{Enter}');

    expect(onSelect).toHaveBeenCalledWith(guests[1]);
    await expect.element(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on Escape, and hands Enter without a highlighted guest to the host', async () => {
    const onSearchAll = vi.fn();
    await render(wrap(<GuestPicker id="gp" label="Find a guest" lookup={vi.fn().mockResolvedValue([])} onSelect={vi.fn()} onSearchAll={onSearchAll} />));

    const box = page.getByRole('combobox', { name: 'Find a guest' });
    await box.fill('nobody');

    await expect.element(page.getByText('No guests match.')).toBeVisible();

    await userEvent.keyboard('{Escape}');

    await expect.element(box).toHaveAttribute('aria-expanded', 'false');

    await userEvent.keyboard('{Enter}');

    expect(onSearchAll).toHaveBeenCalledWith('nobody');
  });
});

describe('GuestsWorkspace', () => {
  it('warns about a duplicate on create, links the match, and creates once told to', async () => {
    const createGuest = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { phone: ['duplicate'], duplicates: [ASHA], duplicateNames: ['Asha Gurung'] } } })
      .mockResolvedValueOnce({ ok: true, data: { id: 'new-id' } });
    await render(wrap(
      <GuestsWorkspace phoneCountry="NP" rows={guests} query="" page={1} hasMore={false} canSeePii lookup={vi.fn()} actions={{ createGuest, updateGuest: vi.fn(), revealGuestPii: vi.fn() }} />,
    ));

    await expect.element(page.getByRole('link', { name: 'Gurung, Asha' }).first()).toHaveAttribute('href', `/dashboard/guests/${ASHA}`);

    await page.getByRole('button', { name: 'New guest' }).click();
    await page.getByLabelText('First name').fill('Asha');
    await page.getByLabelText('Phone').fill('980 123 4567');
    await page.getByLabelText('Nationality').selectOptions('NP');
    await page.getByLabelText('Passport number').fill('N123');
    await page.getByRole('button', { name: 'Create guest' }).click();

    await expect.element(page.getByText('Another guest has this phone number.')).toBeInTheDocument();
    await expect.element(page.getByRole('dialog').getByRole('link', { name: 'Asha Gurung' })).toHaveAttribute('href', `/dashboard/guests/${ASHA}`);
    expect(createGuest.mock.calls[0]![0].input).toMatchObject({ phone: '+9779801234567', passportNo: 'N123', ignoreDuplicates: false });

    await page.getByRole('button', { name: 'Create a new guest anyway' }).click();

    expect(createGuest.mock.calls[1]![0]).toMatchObject({ input: { ignoreDuplicates: true }, idempotencyKey: createGuest.mock.calls[0]![0].idempotencyKey });
    expect(router.push).toHaveBeenCalledWith('/dashboard/guests/new-id');
  });
});

describe('GuestForm: required fields and ID scans', () => {
  it('asks for phone and nationality before calling the server', async () => {
    const createGuest = vi.fn();
    await render(wrap(
      <GuestsWorkspace phoneCountry="NP" rows={guests} query="" page={1} hasMore={false} canSeePii lookup={vi.fn()} actions={{ createGuest, updateGuest: vi.fn(), revealGuestPii: vi.fn() }} />,
    ));

    await page.getByRole('button', { name: 'New guest' }).click();

    await expect.element(page.getByText('Fields marked * are required.')).toBeVisible();

    await page.getByLabelText('First name').fill('Asha');
    await page.getByRole('button', { name: 'Create guest' }).click();

    await expect.element(page.getByText('Enter a phone number.')).toBeVisible();
    await expect.element(page.getByText('Choose the guest\'s nationality.')).toBeVisible();
    expect(createGuest).not.toHaveBeenCalled();
  });

  it('creates a guest from first name, phone and nationality alone, leaving the rest for later', async () => {
    const createGuest = vi.fn().mockResolvedValue({ ok: true, data: { id: ASHA } });
    await render(wrap(
      <GuestsWorkspace phoneCountry="NP" rows={guests} query="" page={1} hasMore={false} canSeePii lookup={vi.fn()} actions={{ createGuest, updateGuest: vi.fn(), revealGuestPii: vi.fn() }} />,
    ));

    await page.getByRole('button', { name: 'New guest' }).click();
    await page.getByLabelText('First name').fill('Ram');
    await page.getByLabelText('Phone').fill('9801234567');
    await page.getByLabelText('Nationality').selectOptions('NP');
    await page.getByRole('button', { name: 'Create guest' }).click();

    await expect.poll(() => createGuest.mock.calls.length).toBe(1);

    const sent = createGuest.mock.calls[0]![0].input;

    expect(sent).toMatchObject({ firstName: 'Ram', email: null, dob: null, idDocNumber: null, passportNo: null, visaNo: null });
  });

  it('hands the new guest\'s nationality to the page that opened the form', async () => {
    const onSaved = vi.fn();
    await render(wrap(
      <GuestForm canSeePii submit={vi.fn().mockResolvedValue({ ok: true, data: { id: ASHA } }) as never} reveal={vi.fn() as never} submissionKey="k" phoneCountry="NP" onSaved={onSaved} />,
    ));
    await page.getByLabelText('First name').fill('Emma');
    await page.getByLabelText('Phone').fill('9801234567');
    await page.getByLabelText('Nationality').selectOptions('GB');
    await page.getByRole('button', { name: 'Create guest' }).click();

    await expect.poll(() => onSaved.mock.calls.length).toBe(1);

    expect(onSaved.mock.calls[0]![1]).toMatchObject({ firstName: 'Emma', nationality: 'GB' });
  });

  it('uploads an ID scan with a new guest and saves its reference', async () => {
    const createGuest = vi.fn().mockResolvedValue({ ok: true, data: { id: 'new-id' } });
    const upload = vi.fn().mockResolvedValue({ key: 'b2-main:org/org_1/id_scan/00000000-0000-4000-8000-000000000009.jpg', url: 'https://bucket.test/put' });
    const fetchMock = vi.spyOn(window, 'fetch').mockResolvedValue(new Response(null, { status: 200 }));
    await render(wrap(
      <GuestsWorkspace phoneCountry="NP" rows={guests} query="" page={1} hasMore={false} canSeePii lookup={vi.fn()} actions={{ createGuest, updateGuest: vi.fn(), revealGuestPii: vi.fn(), idScans: { upload, open: vi.fn() } }} />,
    ));

    await page.getByRole('button', { name: 'New guest' }).click();
    await page.getByLabelText('First name').fill('Pemba');
    await page.getByLabelText('Phone').fill('+44 20 7946 0958');
    await page.getByLabelText('Nationality').selectOptions('GB');
    await userEvent.upload(page.getByLabelText('Add a scan or photo'), new File(['x'], 'passport.jpg', { type: 'image/jpeg' }));

    await expect.element(page.getByText('passport.jpg')).toBeVisible();
    expect(upload).toHaveBeenCalledWith({ contentType: 'image/jpeg', bytes: 1 });
    expect(fetchMock).toHaveBeenCalledWith('https://bucket.test/put', expect.objectContaining({ method: 'PUT' }));

    await page.getByRole('button', { name: 'Create guest' }).click();

    await expect.poll(() => createGuest.mock.calls.length).toBe(1);
    expect(createGuest.mock.calls[0]![0].input).toMatchObject({ nationality: 'GB', idScanKeys: ['b2-main:org/org_1/id_scan/00000000-0000-4000-8000-000000000009.jpg'] });

    fetchMock.mockRestore();
  });

  it('says when storage is off instead of hiding the scans', async () => {
    await render(wrap(
      <GuestsWorkspace phoneCountry="NP" rows={guests} query="" page={1} hasMore={false} canSeePii lookup={vi.fn()} actions={{ createGuest: vi.fn(), updateGuest: vi.fn(), revealGuestPii: vi.fn(), idScans: { upload: null, open: vi.fn() } }} />,
    ));

    await page.getByRole('button', { name: 'New guest' }).click();

    await expect.element(page.getByRole('note')).toHaveTextContent('File storage isn\'t set up');
    expect(page.getByLabelText('Add a scan or photo').elements()).toHaveLength(0);
  });
});

describe('GuestProfile', () => {
  const detail = (canSeePii: boolean): GuestDetail => ({
    ...row(ASHA, 'Asha', 'Gurung', { phone: '+9779801234567' }),
    dob: null,
    address: { city: 'Pokhara' },
    notes: null,
    marketingConsent: false,
    updatedAt: '2026-12-01T04:00:00.000Z',
    idDocType: 'passport',
    piiOnFile: { idDocNumber: false, passportNo: true, visaNo: false },
    canSeePii,
  });

  it('hides ID numbers from a role without guest.pii.read', async () => {
    await render(wrap(<GuestProfile phoneCountry="NP" guest={detail(false)} />));

    const documents = page.getByRole('region', { name: 'ID documents' });

    await expect.element(documents).toHaveTextContent(/Passport number\s*Hidden/);
    await expect.element(page.getByRole('button', { name: 'Show numbers' })).not.toBeInTheDocument();
  });

  it('shows the numbers only on request, through the audited reveal', async () => {
    const revealGuestPii = vi.fn().mockResolvedValue({ ok: true, data: { idDocNumber: null, passportNo: 'N1234567', visaNo: null } });
    await render(wrap(<GuestProfile phoneCountry="NP" guest={detail(true)} revealPii={revealGuestPii} />));

    await expect.element(page.getByText('On file')).toBeInTheDocument();
    expect(revealGuestPii).not.toHaveBeenCalled();

    await page.getByRole('button', { name: 'Show numbers' }).click();

    await expect.element(page.getByText('N1234567')).toBeInTheDocument();
    expect(revealGuestPii).toHaveBeenCalledWith({ input: { id: ASHA } });
    await expect.element(page.getByText('Viewing these numbers was recorded in the audit log.')).toBeInTheDocument();
  });
});

describe('FindOrCreateGuest', () => {
  it('creates a guest who isn\'t on file from the typed name and chooses them, without submitting the form around it', async () => {
    const lookup = vi.fn().mockResolvedValue([]);
    const createGuest = vi.fn().mockResolvedValue({ ok: true, data: { id: 'new-id' } });
    const onSelect = vi.fn();
    const outerSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    await render(wrap(
      <form onSubmit={outerSubmit}>
        <FindOrCreateGuest
          id="fc"
          label="Find guest"
          lookup={lookup}
          creation={{ createGuest, revealGuestPii: vi.fn(), canSeePii: false, country: 'NP' }}
          createDescription="Saved to the guest list, then added to this group."
          onSelect={onSelect}
        />
      </form>,
    ));

    await page.getByRole('combobox', { name: 'Find guest' }).fill('Bikash Kumar Rai');

    await expect.element(page.getByText('No guests match.')).toBeInTheDocument();

    await page.getByRole('button', { name: 'New guest' }).click();

    await expect.element(page.getByLabelText('First name')).toHaveValue('Bikash');
    await expect.element(page.getByLabelText('Last name')).toHaveValue('Kumar Rai');

    await page.getByLabelText('Phone').fill('980 123 4567');
    await page.getByLabelText('Nationality').selectOptions('NP');
    await page.getByRole('button', { name: 'Create guest' }).click();

    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledWith({ id: 'new-id', name: 'Bikash Kumar Rai' }));

    expect(createGuest.mock.calls[0]![0].input).toMatchObject({ firstName: 'Bikash', lastName: 'Kumar Rai', phone: '+9779801234567' });
    expect(outerSubmit).not.toHaveBeenCalled();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('is only the search without permission to create guests', async () => {
    await render(wrap(<FindOrCreateGuest id="fc" label="Find guest" lookup={vi.fn()} creation={null} createDescription="" onSelect={vi.fn()} />));

    await expect.element(page.getByRole('combobox', { name: 'Find guest' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'New guest' })).not.toBeInTheDocument();
  });
});
