'use client';

import type { ImageRef, WebsiteContent, WebsiteTemplate } from '../content';
import type { PhotoView } from '../service/photos';
import type { SiteRoomType } from '../site';
import { ArrowDown, ArrowUp, ImagePlus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/libs/I18nNavigation';
import { siteOrigin } from '@/libs/SiteHost';
import { cn } from '@/utils/Helpers';
import { AMENITIES, LIMITS, mediaInUse, WEBSITE_TEMPLATES } from '../content';
import { LocalizedField, PhotoPicker, Thumb } from './editorFields';

// One form per section of the site (Unit 10.1). Each edits its slice of the working copy; the editor saves it.

const control = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

const rowButton = 'size-8 text-muted-foreground';

export type PhotoTools = {
  photos: PhotoView[];
  photoUrl: (id: string) => string;
  upload: () => void;
  uploading: boolean;
};

function move<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

const pickerTools = (tools: PhotoTools) => ({ photos: tools.photos, photoUrl: tools.photoUrl, onUpload: tools.upload, uploading: tools.uploading });

export function TemplateForm(props: { value: WebsiteTemplate; onChange: (value: WebsiteTemplate) => void }) {
  const t = useTranslations('WebsiteEditor');
  return (
    <fieldset>
      <legend className="sr-only">{t('section_template')}</legend>
      <ul className="divide-y rounded-lg border bg-card">
        {WEBSITE_TEMPLATES.map(template => (
          <li key={template}>
            <label className="
              flex cursor-pointer items-start gap-3 px-4 py-3
              hover:bg-accent
            "
            >
              <input
                type="radio"
                name="site-template"
                className={cn(control, `mt-0.5`)}
                checked={props.value === template}
                onChange={() => props.onChange(template)}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">{t(`template_${template}`)}</span>
                <span className="text-sm text-muted-foreground">{t(`template_${template}_description`)}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

/** The site's address, `{slug}.<SITE_DOMAIN>` (Unit 10.2). Changing it moves a published site at once. */
export function AddressForm(props: { value: string; saved: string | null; siteDomain: string | null; live: boolean; error?: string; onChange: (value: string) => void }) {
  const t = useTranslations('WebsiteEditor');
  const id = 'site-address';
  return (
    <div className="flex flex-col gap-4">
      <Field id={id} label={t('address_label')} hint={t('address_hint')} error={props.error}>
        <div className="
          flex max-w-xl items-center rounded-md border bg-background
          focus-within:border-ring focus-within:ring-[3px]
          focus-within:ring-ring/50
        "
        >
          <Input
            id={id}
            value={props.value}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            className="
              min-w-0 flex-1 border-0 num shadow-none
              focus-visible:ring-0
            "
            {...describedBy(id, props.error, true)}
            onChange={event => props.onChange(event.target.value.toLowerCase())}
          />
          {props.siteDomain && (
            <span className="shrink-0 pr-3 num text-sm text-muted-foreground">
              .
              {props.siteDomain}
            </span>
          )}
        </div>
      </Field>
      {props.saved && props.siteDomain && (
        <p className="text-sm text-muted-foreground">
          {t(props.live ? 'address_live' : 'address_after_publish')}
          {' '}
          <a
            href={siteOrigin(props.saved, props.siteDomain)}
            target="_blank"
            rel="noopener"
            className="num text-foreground underline underline-offset-4"
          >
            {siteOrigin(props.saved, props.siteDomain).replace(/^https?:\/\//, '')}
          </a>
        </p>
      )}
      {props.live && props.saved && props.value !== props.saved && (
        <p className="text-sm text-muted-foreground">
          {t('address_move_warning')}
        </p>
      )}
      {!props.siteDomain && <p className="text-sm text-muted-foreground">{t('address_not_served')}</p>}
    </div>
  );
}

export function HeroForm(props: { value: WebsiteContent['hero']; propertyName: string; tools: PhotoTools; onChange: (value: WebsiteContent['hero']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const set = (patch: Partial<WebsiteContent['hero']>) => props.onChange({ ...props.value, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <LocalizedField id="hero-headline" label={t('hero_headline')} hint={t('hero_headline_hint', { name: props.propertyName })} max={LIMITS.headline} value={props.value.headline} onChange={headline => set({ headline })} />
      <LocalizedField id="hero-tagline" label={t('hero_tagline')} hint={t('hero_tagline_hint')} max={LIMITS.tagline} rows={2} value={props.value.tagline} onChange={tagline => set({ tagline })} />
      <PhotoPicker id="hero-photo" label={t('hero_photo')} value={props.value.image} {...pickerTools(props.tools)} onChange={image => set({ image })} />
    </div>
  );
}

export function AboutForm(props: { value: WebsiteContent['about']; tools: PhotoTools; onChange: (value: WebsiteContent['about']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const set = (patch: Partial<WebsiteContent['about']>) => props.onChange({ ...props.value, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <LocalizedField id="about-title" label={t('about_title')} hint={t('about_title_hint')} max={LIMITS.title} value={props.value.title} onChange={title => set({ title })} />
      <LocalizedField id="about-body" label={t('about_body')} hint={t('about_body_hint')} max={LIMITS.body} rows={8} value={props.value.body} onChange={body => set({ body })} />
      <PhotoPicker id="about-photo" label={t('about_photo')} value={props.value.image} {...pickerTools(props.tools)} onChange={image => set({ image })} />
    </div>
  );
}

export function RoomsForm(props: { value: WebsiteContent['rooms']; roomTypes: SiteRoomType[]; roomsHref: string; tools: PhotoTools; onChange: (value: WebsiteContent['rooms']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const active = props.roomTypes.filter(type => type.isActive);
  const shown = new Set(props.value.map(room => room.roomTypeId));
  const nameOf = (id: string) => props.roomTypes.find(type => type.id === id)?.name ?? '';
  const update = (index: number, patch: Partial<WebsiteContent['rooms'][number]>) => props.onChange(props.value.map((room, i) => (i === index ? { ...room, ...patch } : room)));

  if (active.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t.rich('rooms_none', { link: chunks => (
          <Link
            className="underline underline-offset-4"
            href={props.roomsHref}
          >
            {chunks}
          </Link>
        ) })}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('rooms_pick')}</legend>
        <p className="text-xs text-muted-foreground">{props.value.length === 0 ? t('rooms_pick_hint_all') : t('rooms_pick_hint')}</p>
        <ul
          className="
            grid gap-x-6 gap-y-2 pt-1
            sm:grid-cols-2
          "
        >
          {active.map(type => (
            <li key={type.id}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className={control}
                  checked={shown.has(type.id)}
                  onChange={event => props.onChange(event.target.checked
                    ? [...props.value, { roomTypeId: type.id, description: { en: '', ne: '' }, image: null }]
                    : props.value.filter(room => room.roomTypeId !== type.id))}
                />
                {type.name}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {props.value.length > 0 && (
        <ol className="divide-y rounded-lg border bg-card">
          {props.value.map((room, i) => (
            <li key={room.roomTypeId} className="flex flex-col gap-4 p-4">
              <div className="flex items-center gap-2">
                <h3 className="mr-auto text-sm font-medium">
                  {nameOf(room.roomTypeId)}
                  {!active.some(type => type.id === room.roomTypeId) && (
                    <span className="ml-2 font-normal text-muted-foreground">
                      {t('rooms_inactive')}
                    </span>
                  )}
                </h3>
                <Button type="button" size="icon" variant="ghost" className={rowButton} disabled={i === 0} aria-label={t('move_up', { name: nameOf(room.roomTypeId) })} onClick={() => props.onChange(move(props.value, i, i - 1))}>
                  <ArrowUp aria-hidden="true" />
                </Button>
                <Button type="button" size="icon" variant="ghost" className={rowButton} disabled={i === props.value.length - 1} aria-label={t('move_down', { name: nameOf(room.roomTypeId) })} onClick={() => props.onChange(move(props.value, i, i + 1))}>
                  <ArrowDown aria-hidden="true" />
                </Button>
              </div>
              <LocalizedField id={`room-${room.roomTypeId}-text`} label={t('room_description')} max={LIMITS.roomDescription} rows={3} value={room.description} onChange={description => update(i, { description })} />
              <PhotoPicker id={`room-${room.roomTypeId}-photo`} label={t('room_photo')} value={room.image} {...pickerTools(props.tools)} onChange={image => update(i, { image })} />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * The photo library and the photos page. Uploading adds to the library; "Add to photos" puts one on the
 * site's photos section, in order. A photo the draft or the published site uses can't be removed.
 */
export function GalleryForm(props: {
  value: WebsiteContent['gallery'];
  content: WebsiteContent;
  publishedContent: WebsiteContent | null;
  tools: PhotoTools;
  storage: boolean;
  removing: string | null;
  onRemovePhoto: (id: string) => void;
  onChange: (value: WebsiteContent['gallery']) => void;
}) {
  const t = useTranslations('WebsiteEditor');
  const inGallery = new Set(props.value.map(image => image.mediaId));
  const used = new Set([...mediaInUse(props.content), ...(props.publishedContent ? mediaInUse(props.publishedContent) : [])]);
  const known = new Set(props.tools.photos.map(photo => photo.id));
  const gallery = props.value.filter(image => known.has(image.mediaId));
  const update = (index: number, image: ImageRef) => props.onChange(gallery.map((item, i) => (i === index ? image : item)));

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="gallery-title" className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-4">
          <h3 id="gallery-title" className="text-sm font-medium">{t('gallery_title')}</h3>
          <span className="num text-xs text-muted-foreground">{t('count_of', { count: gallery.length, max: LIMITS.gallery })}</span>
        </div>
        {gallery.length === 0
          ? <p className="text-sm text-muted-foreground">{t('gallery_empty')}</p>
          : (
              <ol className="divide-y rounded-lg border bg-card">
                {gallery.map((image, i) => (
                  <li
                    key={image.mediaId}
                    className="
                      grid gap-4 p-4
                      sm:grid-cols-[8rem_1fr]
                    "
                  >
                    <Thumb
                      src={props.tools.photoUrl(image.mediaId)}
                      className="aspect-4/3 w-32"
                    />
                    <div className="flex min-w-0 flex-col gap-3">
                      <LocalizedField id={`gallery-${image.mediaId}-alt`} label={t('photo_alt')} max={LIMITS.alt} value={image.alt} onChange={alt => update(i, { ...image, alt })} />
                      <div className="flex flex-wrap gap-1">
                        <Button type="button" size="icon" variant="ghost" className={rowButton} disabled={i === 0} aria-label={t('move_photo_up', { n: i + 1 })} onClick={() => props.onChange(move(gallery, i, i - 1))}>
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button type="button" size="icon" variant="ghost" className={rowButton} disabled={i === gallery.length - 1} aria-label={t('move_photo_down', { n: i + 1 })} onClick={() => props.onChange(move(gallery, i, i + 1))}>
                          <ArrowDown aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground"
                          onClick={() => props.onChange(gallery.filter((_, j) => j !== i))}
                        >
                          {t('gallery_take_out')}
                        </Button>
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
      </section>

      <section aria-labelledby="library-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 id="library-title" className="text-sm font-medium">{t('library_title')}</h3>
            <p className="text-xs text-muted-foreground">{props.storage ? t('library_hint') : t('library_no_storage')}</p>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={!props.storage} pending={props.tools.uploading} onClick={props.tools.upload}>
            <ImagePlus aria-hidden="true" />
            {t('upload')}
          </Button>
        </div>
        {props.tools.photos.length === 0
          ? (
              <p className="
                rounded-lg border border-dashed px-4 py-6 text-center text-sm
                text-muted-foreground
              "
              >
                {t('library_empty')}
              </p>
            )
          : (
              <ul
                className="
                  grid grid-cols-2 gap-3
                  sm:grid-cols-3
                  xl:grid-cols-4
                "
              >
                {props.tools.photos.map(photo => (
                  <li key={photo.id} className="flex flex-col gap-2">
                    <Thumb
                      src={props.tools.photoUrl(photo.id)}
                      className="aspect-4/3 w-full"
                    />
                    <div className="flex items-center gap-1">
                      <span className="
                        mr-auto num text-xs text-muted-foreground
                      "
                      >
                        {`${photo.width}×${photo.height}`}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-xs"
                        disabled={inGallery.has(photo.id) || gallery.length >= LIMITS.gallery}
                        onClick={() => props.onChange([...gallery, { mediaId: photo.id, alt: { en: '', ne: '' } }])}
                      >
                        {inGallery.has(photo.id) ? t('gallery_added') : t('gallery_add')}
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className={rowButton}
                        disabled={used.has(photo.id) || inGallery.has(photo.id)}
                        pending={props.removing === photo.id}
                        title={used.has(photo.id) || inGallery.has(photo.id) ? t('library_in_use') : undefined}
                        aria-label={t('library_remove', { width: photo.width, height: photo.height })}
                        onClick={() => props.onRemovePhoto(photo.id)}
                      >
                        <Trash2 aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
      </section>
    </div>
  );
}

export function AmenitiesForm(props: { value: WebsiteContent['amenities']; onChange: (value: WebsiteContent['amenities']) => void }) {
  const t = useTranslations('Website');
  const editor = useTranslations('WebsiteEditor');
  const chosen = new Set(props.value);
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{editor('amenities_pick')}</legend>
      <ul
        className="
          grid gap-x-6 gap-y-2
          sm:grid-cols-2
          xl:grid-cols-3
        "
      >
        {AMENITIES.map(amenity => (
          <li key={amenity}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={control}
                checked={chosen.has(amenity)}
                // The site lists them in this fixed order, whatever order they were ticked in
                onChange={event => props.onChange(AMENITIES.filter(item => (item === amenity ? event.target.checked : chosen.has(item))))}
              />
              {t(`amenity_${amenity}`)}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}

export function PoliciesForm(props: { value: WebsiteContent['policies']; times: { checkin: string; checkout: string }; settingsHref: string; onChange: (value: WebsiteContent['policies']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const set = (patch: Partial<WebsiteContent['policies']>) => props.onChange({ ...props.value, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">
        {t.rich('policies_times', {
          checkin: props.times.checkin,
          checkout: props.times.checkout,
          time: chunks => <span className="num text-foreground">{chunks}</span>,
          link: chunks => <Link className="underline underline-offset-4" href={props.settingsHref}>{chunks}</Link>,
        })}
      </p>
      {(['cancellation', 'children', 'pets', 'other'] as const).map(key => (
        <LocalizedField key={key} id={`policy-${key}`} label={t(`policy_${key}`)} max={LIMITS.policy} rows={3} value={props.value[key]} onChange={text => set({ [key]: text })} />
      ))}
    </div>
  );
}

export function ContactForm(props: { value: WebsiteContent['contact']; propertyAddress: string[]; errors: Record<string, string>; onChange: (value: WebsiteContent['contact']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const set = (patch: Partial<WebsiteContent['contact']>) => props.onChange({ ...props.value, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <div
        className="
          grid gap-6
          md:grid-cols-2
        "
      >
        <Field id="contact-phone" label={t('contact_phone')} hint={t('contact_phone_hint')} error={props.errors.phone}>
          <Input id="contact-phone" type="tel" inputMode="tel" autoComplete="off" maxLength={LIMITS.phone} value={props.value.phone} onChange={event => set({ phone: event.target.value })} {...describedBy('contact-phone', props.errors.phone, true)} />
        </Field>
        <Field id="contact-email" label={t('contact_email')} hint={t('contact_email_hint')} error={props.errors.email}>
          <Input id="contact-email" type="email" autoComplete="off" maxLength={LIMITS.email} value={props.value.email} onChange={event => set({ email: event.target.value })} {...describedBy('contact-email', props.errors.email, true)} />
        </Field>
      </div>
      <LocalizedField
        id="contact-address"
        label={t('contact_address')}
        hint={props.propertyAddress.length > 0 ? t('contact_address_hint', { address: props.propertyAddress.join(', ') }) : t('contact_address_hint_none')}
        max={LIMITS.address}
        rows={3}
        value={props.value.address}
        onChange={address => set({ address })}
      />
    </div>
  );
}

export function SeoForm(props: { value: WebsiteContent['seo']; propertyName: string; onChange: (value: WebsiteContent['seo']) => void }) {
  const t = useTranslations('WebsiteEditor');
  const set = (patch: Partial<WebsiteContent['seo']>) => props.onChange({ ...props.value, ...patch });
  return (
    <div className="flex flex-col gap-6">
      <LocalizedField id="seo-title" label={t('seo_title')} hint={t('seo_title_hint', { name: props.propertyName })} max={LIMITS.seoTitle} value={props.value.title} onChange={title => set({ title })} />
      <LocalizedField id="seo-description" label={t('seo_description')} hint={t('seo_description_hint')} max={LIMITS.seoDescription} rows={3} value={props.value.description} onChange={description => set({ description })} />
    </div>
  );
}

const GATEWAY_NAMES: Record<string, string> = { khalti: 'Khalti', fonepay: 'Fonepay' };

/**
 * How the site takes bookings (Unit 10.3): online through the property's payment gateways (set up under
 * Settings → Payments), and, if the hotel allows it, booking now and paying at the hotel. Applies at once.
 */
export function BookingForm(props: { payAtHotel: boolean; gateways: string[]; gatewaysHref: string; onChange: (value: boolean) => void }) {
  const t = useTranslations('WebsiteEditor');
  return (
    <div className="flex max-w-xl flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{t('booking_online')}</p>
        <p className="text-sm text-muted-foreground">
          {props.gateways.length > 0
            ? t('booking_gateways', { names: props.gateways.map(name => (name === 'fake' ? t('gateway_fake') : GATEWAY_NAMES[name] ?? name)).join(', ') })
            : t('booking_no_gateways')}
          {' '}
          <Link
            href={props.gatewaysHref}
            className="text-foreground underline underline-offset-4"
          >
            {t('booking_gateways_link')}
          </Link>
        </p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="
            mt-0.5 size-4 accent-primary
            focus-visible:outline-2 focus-visible:outline-offset-2
            focus-visible:outline-ring
          "
          checked={props.payAtHotel}
          onChange={event => props.onChange(event.target.checked)}
        />
        <span>
          {t('booking_pay_at_hotel')}
          <span className="block text-xs text-muted-foreground">{t('booking_pay_at_hotel_hint')}</span>
        </span>
      </label>
      {props.gateways.length === 0 && !props.payAtHotel && (
        <p className="text-sm text-muted-foreground">{t('booking_off')}</p>
      )}
    </div>
  );
}
