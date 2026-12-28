import type { WebsiteEditorView } from '../queries';
import type { WebsiteEditorCalls } from './WebsiteEditor';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { emptyContent } from '../content';
import { WebsiteEditor } from './WebsiteEditor';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

// Settings → Website (Unit 10.1): a form per section saved to the draft, publish only from a saved draft, and
// photos uploaded straight to storage, then added to the library.

const PROPERTY = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099', name: 'Fewa Lakeside', timezone: 'Asia/Kathmandu', checkinTime: '14:00', checkoutTime: '12:00', address: ['Lakeside Road', 'Pokhara, Kaski'] };
const LINKS = { preview: '/site-preview/pokhara', published: '/site-preview/pokhara?view=published', rooms: '/dashboard/pokhara/settings/rooms', settings: '/dashboard/pokhara/settings', gateways: '/dashboard/pokhara/settings/payments', photoBase: '/site-preview/pokhara/photo' };
const PHOTO = { id: '00000000-0000-4000-8000-0000000000a1', width: 2400, height: 1600, smallWidth: 1200, smallHeight: 800, createdAt: '2026-12-28T10:00:00Z' };
const SAVED_AT = '2026-12-28T10:30:00.000Z';

const view = (extra: Partial<WebsiteEditorView> = {}): WebsiteEditorView => ({
  template: 'classic',
  slug: 'fewa-lakeside',
  content: emptyContent(),
  savedAt: null,
  published: false,
  publishedAt: null,
  publishedTemplate: null,
  publishedContent: null,
  unpublishedChanges: false,
  photos: [],
  roomTypes: [{ id: '00000000-0000-4000-8000-0000000000d1', name: 'Deluxe lake view', maxOccupancy: 3, maxAdults: 2, maxChildren: 1, sort: 1, isActive: true }],
  storage: true,
  payAtHotel: false,
  gateways: ['khalti'],
  domain: null,
  ...extra,
});

const calls = () => ({
  save: vi.fn(async (call: { input: any }) => ({ ok: true as const, data: { savedAt: SAVED_AT, value: call.input.value } })),
  setAddress: vi.fn(async (call: { input: any }) => ({ ok: true as const, data: { slug: call.input.slug } })),
  setBooking: vi.fn(async (call: { input: any }) => ({ ok: true as const, data: { payAtHotel: call.input.payAtHotel } })),
  publish: vi.fn().mockResolvedValue({ ok: true, data: { publishedAt: '2026-12-28T10:31:00.000Z' } }),
  unpublish: vi.fn().mockResolvedValue({ ok: true, data: { published: false } }),
  addPhoto: vi.fn().mockResolvedValue({ ok: true, data: PHOTO }),
  removePhoto: vi.fn().mockResolvedValue({ ok: true, data: { mediaId: PHOTO.id } }),
  requestUpload: vi.fn().mockResolvedValue({ key: 'org/o/property/p/website_upload/x.jpg', url: 'https://bucket.example/put' }),
  domain: { add: vi.fn(), check: vi.fn(), remove: vi.fn() },
});

const show = (c: ReturnType<typeof calls>, v = view()) => render(
  <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
    <WebsiteEditor view={v} property={PROPERTY} links={LINKS} siteDomain="stayflo.com" domainsAvailable calls={c as unknown as WebsiteEditorCalls} />
  </NextIntlClientProvider>,
);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('WebsiteEditor (Units 10.1–10.4)', () => {
  it('saves the template as its own section, then publishes the saved draft', async () => {
    const c = calls();
    await show(c);

    await expect.element(page.getByText('Not published yet')).toBeVisible();
    await expect.element(page.getByRole('link', { name: /Preview draft/ })).toHaveAttribute('href', '/site-preview/pokhara');

    await page.getByRole('radio', { name: /Horizon/ }).click();

    // Unsaved: the section is marked, and publishing waits for the save
    await expect.element(page.getByRole('button', { name: /Template.*Unsaved changes/ })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    await expect.element(page.getByText('Save or discard your changes first')).toBeVisible();

    await page.getByRole('button', { name: 'Save draft' }).click();

    await expect.element(page.getByText('Template saved to the draft.')).toBeVisible();
    expect(c.save).toHaveBeenCalledWith({ propertySlug: 'pokhara', propertyId: PROPERTY.propertyId, input: { section: 'template', value: 'horizon' } });

    await page.getByRole('button', { name: 'Publish', exact: true }).click();

    await expect.element(page.getByText('Published', { exact: true })).toBeVisible();
    expect(c.publish).toHaveBeenCalledWith(expect.objectContaining({ input: { draftSavedAt: SAVED_AT } }));
    // Live and unchanged: nothing more to publish
    await expect.element(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Unpublish' })).toBeVisible();
  });

  it('edits a text in both languages and can discard it', async () => {
    const c = calls();
    await show(c);
    await page.getByRole('button', { name: 'Front page' }).click();

    await expect.element(page.getByText('Empty: the site shows “Fewa Lakeside”.')).toBeVisible();

    await page.getByRole('group', { name: 'Headline', exact: true }).getByLabelText('English').fill('Rooms on the lake');
    await page.getByRole('group', { name: 'Headline', exact: true }).getByLabelText('Nepali').fill('तालछेउका कोठा');
    await page.getByRole('button', { name: 'Discard changes' }).click();

    await expect.element(page.getByRole('group', { name: 'Headline', exact: true }).getByLabelText('English')).toHaveValue('');

    await page.getByRole('group', { name: 'Headline', exact: true }).getByLabelText('English').fill('Rooms on the lake');
    await page.getByRole('button', { name: 'Save draft' }).click();

    await expect.element(page.getByText('Front page saved to the draft.')).toBeVisible();
    expect(c.save.mock.calls[0]![0].input).toEqual({ section: 'hero', value: { headline: { en: 'Rooms on the lake', ne: '' }, tagline: { en: '', ne: '' }, image: null } });
  });

  it('checks the contact fields before saving, under each field', async () => {
    const c = calls();
    await show(c);
    await page.getByRole('button', { name: 'Contact' }).click();

    await expect.element(page.getByText('Empty: Lakeside Road, Pokhara, Kaski, from Settings → Property.')).toBeVisible();

    await page.getByLabelText('Email').fill('front desk');
    await page.getByRole('button', { name: 'Save draft' }).click();

    await expect.element(page.getByText('Enter an email address like name@hotel.com.')).toBeVisible();
    await expect.element(page.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(c.save).not.toHaveBeenCalled();
  });

  it('says when someone else changed the draft before publishing', async () => {
    const c = calls();
    c.publish.mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x' } });
    await show(c, view({ savedAt: SAVED_AT }));
    await page.getByRole('button', { name: 'Publish', exact: true }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Someone changed the draft since you opened it.');
  });

  it('uploads photos to storage, adds them to the library, and puts one in the photos section', async () => {
    const c = calls();
    const put = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    await show(c);
    await page.getByRole('button', { name: 'Photos', exact: true }).click();

    await expect.element(page.getByText('No photos yet.')).toBeVisible();

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0])], 'lake.jpg', { type: 'image/jpeg' });
    const svg = new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' });
    const transfer = new DataTransfer();
    transfer.items.add(file);
    transfer.items.add(svg);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));

    await expect.element(page.getByRole('alert')).toHaveTextContent('logo.svg: only JPEG, PNG or WebP.');
    expect(c.requestUpload).toHaveBeenCalledTimes(1);
    expect(c.requestUpload).toHaveBeenCalledWith(expect.objectContaining({ input: { contentType: 'image/jpeg', bytes: 4 } }));
    expect(put).toHaveBeenCalledWith('https://bucket.example/put', expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } }));
    expect(c.addPhoto).toHaveBeenCalledWith(expect.objectContaining({ input: { key: 'org/o/property/p/website_upload/x.jpg' } }));

    await page.getByRole('button', { name: 'Add to photos' }).click();

    await expect.element(page.getByText('1 of 24')).toBeVisible();
    // In the working copy's gallery: not removable from the library
    await expect.element(page.getByRole('button', { name: 'Remove photo 2400 × 1600' })).toBeDisabled();

    await page.getByRole('group', { name: 'Describe the photo' }).getByLabelText('English').fill('Boats at dawn');
    await page.getByRole('button', { name: 'Save draft' }).click();

    expect(c.save.mock.calls[0]![0].input).toEqual({ section: 'gallery', value: [{ mediaId: PHOTO.id, alt: { en: 'Boats at dawn', ne: '' } }] });
  });

  it('removes a photo nothing uses, and keeps one the published site shows', async () => {
    const c = calls();
    const other = { ...PHOTO, id: '00000000-0000-4000-8000-0000000000a2', width: 1600, height: 1200 };
    const published = { ...emptyContent(), hero: { headline: { en: '', ne: '' }, tagline: { en: '', ne: '' }, image: { mediaId: other.id, alt: { en: '', ne: '' } } } };
    await show(c, view({ photos: [PHOTO, other], published: true, publishedAt: SAVED_AT, publishedTemplate: 'classic', publishedContent: published, savedAt: SAVED_AT }));
    await page.getByRole('button', { name: 'Photos', exact: true }).click();

    await expect.element(page.getByRole('button', { name: 'Remove photo 1600 × 1200' })).toBeDisabled();

    await page.getByRole('button', { name: 'Remove photo 2400 × 1600' }).click();

    await expect.element(page.getByRole('button', { name: 'Remove photo 2400 × 1600' })).not.toBeInTheDocument();
    expect(c.removePhoto).toHaveBeenCalledWith(expect.objectContaining({ input: { mediaId: PHOTO.id } }));
    // The draft (empty) differs from the published copy (a hero photo)
    await expect.element(page.getByText('Published · draft has changes')).toBeVisible();
  });

  it('chooses the site\'s address, starting from the property\'s slug, and refuses one another hotel has', async () => {
    const c = calls();
    c.setAddress.mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { slug: ['taken'] } } } as any);
    await show(c, view({ slug: null }));

    // A new site: the address is filled in but not saved, so publishing waits for it
    await expect.element(page.getByRole('button', { name: /Web address.*Unsaved changes/ })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();

    await page.getByRole('button', { name: /Web address/ }).click();

    await expect.element(page.getByLabelText('Address', { exact: true })).toHaveValue('pokhara');
    await expect.element(page.getByText('.stayflo.com')).toBeVisible();

    await page.getByLabelText('Address', { exact: true }).fill('www');
    await page.getByRole('button', { name: 'Save address' }).click();

    await expect.element(page.getByText(/Some words, such as www and admin, are reserved/)).toBeVisible();
    expect(c.setAddress).not.toHaveBeenCalled();

    await page.getByLabelText('Address', { exact: true }).fill('fewa');
    await page.getByRole('button', { name: 'Save address' }).click();

    await expect.element(page.getByText('Another hotel already uses this address. Choose another one.')).toBeVisible();

    await page.getByLabelText('Address', { exact: true }).fill('fewa-lakeside');
    await page.getByRole('button', { name: 'Save address' }).click();

    await expect.element(page.getByText('Address saved.')).toBeVisible();
    expect(c.setAddress).toHaveBeenLastCalledWith({ propertySlug: 'pokhara', propertyId: PROPERTY.propertyId, input: { slug: 'fewa-lakeside' } });
    await expect.element(page.getByRole('link', { name: 'fewa-lakeside.stayflo.com' })).toHaveAttribute('href', 'https://fewa-lakeside.stayflo.com');
  });

  it('sends the editor to the address when publishing needs one', async () => {
    const c = calls();
    c.publish.mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { slug: ['required'] } } });
    await show(c, view({ savedAt: SAVED_AT }));
    await page.getByRole('button', { name: 'Publish', exact: true }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Choose the site\'s web address before publishing.');
    await expect.element(page.getByRole('heading', { name: 'Web address' })).toBeVisible();
  });

  it('turns paying at the hotel on at once, outside the draft (Unit 10.3)', async () => {
    const c = calls();
    show(c);
    await page.getByRole('button', { name: 'Online booking' }).click();

    await expect.element(page.getByText('Guests pay with Khalti when they book.')).toBeVisible();

    await page.getByRole('checkbox', { name: /pay at the hotel/ }).click();
    await page.getByRole('button', { name: 'Save setting' }).click();

    await expect.element(page.getByText('Booking setting saved.')).toBeVisible();
    expect(c.setBooking).toHaveBeenCalledWith(expect.objectContaining({ input: { payAtHotel: true } }));
    expect(c.save).not.toHaveBeenCalled();
  });

  it('opens the custom domain section with its own buttons, not the save bar (Unit 10.4)', async () => {
    const c = calls();
    show(c);
    await page.getByRole('button', { name: 'Custom domain' }).click();

    await expect.element(page.getByLabelText('Your domain')).toBeVisible();
    await expect.element(page.getByText('the site stays at fewa-lakeside.stayflo.com', { exact: false })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
  });
});
