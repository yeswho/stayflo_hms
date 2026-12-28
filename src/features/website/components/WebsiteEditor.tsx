'use client';

import type { SectionName, WebsiteContent, WebsiteTemplate } from '../content';
import type { WebsiteEditorView } from '../queries';
import type { PhotoView } from '../service/photos';
import type { DomainCalls } from './DomainPanel';
import type { PhotoTools } from './editorSections';
import type { ActionResult } from '@/server/action';
import { ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { useRouter } from '@/libs/I18nNavigation';
import { isSiteSlug, publicOrigin, siteOrigin } from '@/libs/SiteHost';
import { cn } from '@/utils/Helpers';
import { formatInstant } from '@/utils/nepali-date';
import { SECTION_SCHEMAS } from '../content';
import { PHOTO_MAX_BYTES, PHOTO_TYPES } from '../model';
import { DomainPanel } from './DomainPanel';
import { AboutForm, AddressForm, AmenitiesForm, BookingForm, ContactForm, GalleryForm, HeroForm, PoliciesForm, RoomsForm, SeoForm, TemplateForm } from './editorSections';

type PropertyCall = { propertySlug: string; propertyId: string; input: unknown };

export type WebsiteEditorCalls = {
  save: (call: PropertyCall) => Promise<ActionResult<{ savedAt: string; value: unknown }>>;
  setAddress: (call: PropertyCall) => Promise<ActionResult<{ slug: string }>>;
  setBooking: (call: PropertyCall) => Promise<ActionResult<{ payAtHotel: boolean }>>;
  publish: (call: PropertyCall) => Promise<ActionResult<{ publishedAt: string }>>;
  unpublish: (call: PropertyCall) => Promise<ActionResult<{ published: boolean }>>;
  addPhoto: (call: PropertyCall) => Promise<ActionResult<PhotoView>>;
  removePhoto: (call: PropertyCall) => Promise<ActionResult<{ mediaId: string }>>;
  requestUpload: (call: PropertyCall) => Promise<{ key: string; url: string } | null>;
  domain: DomainCalls;
};

/**
 * Settings applied at once (not part of the draft): the address and how the site takes bookings. The custom
 * domain (Unit 10.4) has its own buttons, so it has no save bar.
 */
type Setting = 'address' | 'booking';
type Part = 'template' | Setting | 'domain' | SectionName;
const PARTS: Part[] = ['template', 'address', 'domain', 'booking', 'hero', 'about', 'rooms', 'gallery', 'amenities', 'policies', 'contact', 'seo'];

type Draft = { template: WebsiteTemplate; content: WebsiteContent };

/** JSON with object keys sorted, so two copies of the same content compare equal whatever their key order. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    : item));
}

const partOf = (draft: Draft, part: Exclude<Part, Setting | 'domain'>): unknown => (part === 'template' ? draft.template : draft.content[part]);

/**
 * Settings → Website (Units 10.1–10.2, FR-22.1, FR-22.2): a form per section of the hotel's site, each saved to
 * the draft on its own; the site's address (its subdomain, needed to publish); a preview of the saved draft in a
 * new tab; and Publish, which copies the saved draft to the public site at its address. Photos upload straight
 * to storage and are resized by `website.media.add`.
 */
export function WebsiteEditor(props: {
  view: WebsiteEditorView;
  property: { propertySlug: string; propertyId: string; name: string; timezone: string; checkinTime: string; checkoutTime: string; address: string[] };
  links: { preview: string; published: string; rooms: string; settings: string; gateways: string; photoBase: string };
  /** SITE_DOMAIN: sites live at `{slug}.<siteDomain>`. Null where hotel websites aren't served. */
  siteDomain: string | null;
  /** Hotels can connect their own domains here (a hosting provider is set, Unit 10.4). */
  domainsAvailable: boolean;
  calls: WebsiteEditorCalls;
}) {
  const t = useTranslations('WebsiteEditor');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [part, setPart] = useState<Part>('template');
  const [saved, setSaved] = useState<Draft>({ template: props.view.template, content: props.view.content });
  const [working, setWorking] = useState<Draft>(saved);
  const [savedAt, setSavedAt] = useState(props.view.savedAt);
  const [slug, setSlug] = useState(props.view.slug);
  // A new site starts from the property's own slug, when it makes a valid address
  const [slugInput, setSlugInput] = useState(() => props.view.slug ?? (isSiteSlug(props.property.propertySlug) ? props.property.propertySlug : ''));
  const [payAtHotel, setPayAtHotel] = useState(props.view.payAtHotel);
  const [payAtHotelInput, setPayAtHotelInput] = useState(props.view.payAtHotel);
  const [published, setPublished] = useState({ on: props.view.published, at: props.view.publishedAt, template: props.view.publishedTemplate, content: props.view.publishedContent });
  const [photos, setPhotos] = useState(props.view.photos);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  const call = (input: unknown) => ({ propertySlug: props.property.propertySlug, propertyId: props.property.propertyId, input });
  const dirty = (p: Part) => {
    if (p === 'domain') {
      return false;
    }
    return p === 'address'
      ? slugInput !== (slug ?? '')
      : p === 'booking' ? payAtHotelInput !== payAtHotel : stable(partOf(working, p)) !== stable(partOf(saved, p));
  };
  const anyDirty = PARTS.some(dirty);
  const changesUnpublished = published.content !== null && (published.template !== saved.template || stable(published.content) !== stable(saved.content));
  const when = (iso: string) => formatInstant(iso, locale, props.property.timezone);

  const failure = (code: string) => code === 'FORBIDDEN'
    ? t('error_forbidden')
    : code === 'TENANT_SUSPENDED' ? t('error_suspended') : t('error_generic');

  const setSection = <K extends SectionName>(key: K, value: WebsiteContent[K]) => {
    setNotice(null);
    setWorking(current => ({ ...current, content: { ...current.content, [key]: value } }));
  };

  /** The contact section is checked here with the server's own schema, so each field gets its message. */
  const contactErrors = () => {
    const parsed = SECTION_SCHEMAS.contact.safeParse(working.content.contact);
    if (parsed.success) {
      return {};
    }
    return Object.fromEntries(parsed.error.issues.map(issue => [String(issue.path[0]), issue.path[0] === 'email' ? t('error_email') : t('error_phone')]));
  };

  const saveAddress = () => {
    const value = slugInput.trim().toLowerCase();
    if (!isSiteSlug(value)) {
      setFieldErrors({ slug: t('error_address_invalid') });
      return;
    }
    setFieldErrors({});
    start(async () => {
      const result = await props.calls.setAddress(call({ slug: value }));
      if (!result.ok) {
        if (result.error.fieldErrors?.slug?.[0] === 'taken') {
          setFieldErrors({ slug: t('error_address_taken') });
        } else if (result.error.code === 'VALIDATION_ERROR') {
          setFieldErrors({ slug: t('error_address_invalid') });
        } else {
          setError(failure(result.error.code));
        }
        return;
      }
      setSlug(result.data.slug);
      setSlugInput(result.data.slug);
      setNotice(t('address_saved'));
      router.refresh();
    });
  };

  const saveBooking = () => {
    start(async () => {
      const result = await props.calls.setBooking(call({ payAtHotel: payAtHotelInput }));
      if (!result.ok) {
        setError(failure(result.error.code));
        return;
      }
      setPayAtHotel(result.data.payAtHotel);
      setPayAtHotelInput(result.data.payAtHotel);
      setNotice(t('booking_saved'));
    });
  };

  const save = () => {
    setError(null);
    setNotice(null);
    if (part === 'address') {
      saveAddress();
      return;
    }
    if (part === 'booking') {
      saveBooking();
      return;
    }
    const errors = part === 'contact' ? contactErrors() : {};
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      return;
    }
    const current = part;
    start(async () => {
      const result = await props.calls.save(call({ section: current, value: partOf(working, current as Exclude<Part, Setting | 'domain'>) }));
      if (!result.ok) {
        const fields = result.error.fieldErrors ?? {};
        setError(result.error.code === 'VALIDATION_ERROR'
          ? (fields.image ? t('error_photo_gone') : fields.rooms ? t('error_room_gone') : t('error_invalid'))
          : failure(result.error.code));
        return;
      }
      const { value } = result.data;
      const apply = (draft: Draft): Draft => current === 'template'
        ? { ...draft, template: value as WebsiteTemplate }
        : { ...draft, content: { ...draft.content, [current]: value } };
      setSaved(apply);
      setWorking(apply);
      setSavedAt(result.data.savedAt);
      setNotice(t('saved', { section: t(`section_${current}`) }));
      router.refresh();
    });
  };

  const publish = () => {
    setError(null);
    setNotice(null);
    start(async () => {
      const result = await props.calls.publish(call({ draftSavedAt: savedAt }));
      if (!result.ok) {
        if (result.error.fieldErrors?.slug) {
          setError(t('error_needs_address'));
          setPart('address');
          return;
        }
        setError(result.error.code === 'CONFLICT' ? t('error_publish_conflict') : failure(result.error.code));
        return;
      }
      setPublished({ on: true, at: result.data.publishedAt, template: saved.template, content: saved.content });
      setNotice(t('published_notice'));
      router.refresh();
    });
  };

  const unpublish = () => {
    setError(null);
    setNotice(null);
    start(async () => {
      const result = await props.calls.unpublish(call({}));
      if (!result.ok) {
        setError(failure(result.error.code));
        return;
      }
      setPublished(current => ({ ...current, on: false }));
      setNotice(t('unpublished_notice'));
      router.refresh();
    });
  };

  const uploadFiles = async (files: File[]) => {
    setError(null);
    setNotice(null);
    setUploading(true);
    const problems: string[] = [];
    try {
      for (const file of files) {
        if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
          problems.push(t('upload_error_type', { name: file.name }));
          continue;
        }
        if (file.size > PHOTO_MAX_BYTES) {
          problems.push(t('upload_error_size', { name: file.name }));
          continue;
        }
        const target = await props.calls.requestUpload(call({ contentType: file.type, bytes: file.size }));
        const put = target && await fetch(target.url, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } }).catch(() => null);
        if (!target || !put?.ok) {
          problems.push(t('upload_error_failed', { name: file.name }));
          continue;
        }
        const result = await props.calls.addPhoto(call({ key: target.key }));
        if (result.ok) {
          setPhotos(current => [...current, result.data]);
          continue;
        }
        const reason = result.error.fieldErrors?.key?.[0];
        problems.push(reason && ['type', 'small', 'unreadable', 'large', 'limit'].includes(reason)
          ? t(`upload_error_${reason}` as 'upload_error_type', { name: file.name })
          : t('upload_error_failed', { name: file.name }));
      }
    } finally {
      setUploading(false);
    }
    if (problems.length > 0) {
      setError(problems.join(' '));
    } else {
      setNotice(t('uploaded', { count: files.length }));
    }
  };

  const removePhoto = (id: string) => {
    setError(null);
    setNotice(null);
    setRemoving(id);
    start(async () => {
      const result = await props.calls.removePhoto(call({ mediaId: id }));
      setRemoving(null);
      if (!result.ok) {
        setError(result.error.code === 'CONFLICT' ? t('error_photo_in_use') : failure(result.error.code));
        return;
      }
      setPhotos(current => current.filter(photo => photo.id !== id));
    });
  };

  const tools: PhotoTools = {
    photos,
    photoUrl: id => `${props.links.photoBase}/${id}/small`,
    upload: () => fileRef.current?.click(),
    uploading,
  };

  const status = published.on
    ? (changesUnpublished ? { tone: 'warn' as const, label: t('status_changes') } : { tone: 'ok' as const, label: t('status_live') })
    : { tone: 'neutral' as const, label: published.content ? t('status_offline') : t('status_never') };

  return (
    <div className="flex flex-col gap-6">
      <div className="
        flex flex-wrap items-center gap-x-4 gap-y-3 rounded-lg border bg-card
        px-4 py-3
      "
      >
        <div className="mr-auto flex min-w-0 flex-col gap-1">
          <StatusBadge tone={status.tone} className="self-start">{status.label}</StatusBadge>
          <p className="text-xs text-muted-foreground">
            {published.at
              ? t.rich('published_at', { date: when(published.at), d: chunks => (
                  <span className="num">
                    {chunks}
                  </span>
                ) })
              : t('published_never')}
            {savedAt && (
              <>
                {' · '}
                {t.rich('saved_at', { date: when(savedAt), d: chunks => (
                  <span className="num">
                    {chunks}
                  </span>
                ) })}
              </>
            )}
          </p>
        </div>
        <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href={props.links.preview} target="_blank" rel="noopener">
          {t('preview')}
          <ExternalLink aria-hidden="true" />
          <span className="sr-only">{t('new_tab')}</span>
        </a>
        {published.on && (
          <>
            <a className={buttonVariants({ size: 'sm', variant: 'ghost' })} href={slug && props.siteDomain ? publicOrigin({ slug, domain: props.view.domain?.status === 'active' ? props.view.domain.hostname : null }, props.siteDomain) : props.links.published} target="_blank" rel="noopener">
              {t('view_published')}
              <span className="sr-only">{t('new_tab')}</span>
            </a>
            <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={unpublish}>{t('unpublish')}</Button>
          </>
        )}
        <Button
          type="button"
          size="sm"
          disabled={anyDirty || (published.on && !changesUnpublished)}
          pending={pending && !uploading && removing === null}
          aria-describedby={anyDirty ? 'publish-hint' : undefined}
          onClick={publish}
        >
          {t('publish')}
        </Button>
        {anyDirty && (
          <p
            id="publish-hint"
            className="basis-full text-xs text-muted-foreground"
          >
            {t('publish_hint_unsaved')}
          </p>
        )}
      </div>

      <div aria-live="polite" className="empty:hidden">
        {error && (
          <p
            role="alert"
            className="
              rounded-md border border-destructive/30 px-3 py-2 text-sm
              text-destructive
            "
          >
            {error}
          </p>
        )}
        {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
      </div>

      <div className="
        grid grid-cols-[minmax(0,1fr)] gap-6
        lg:grid-cols-[13rem_minmax(0,1fr)]
      "
      >
        <nav aria-label={t('sections_label')} className="min-w-0">
          <ul className="
            flex gap-1 overflow-x-auto
            lg:flex-col lg:overflow-visible
          "
          >
            {PARTS.map(item => (
              <li key={item}>
                <button
                  type="button"
                  aria-current={part === item ? 'true' : undefined}
                  className={cn(`
                    flex h-9 w-full items-center gap-2 rounded-md px-3 text-left
                    text-sm whitespace-nowrap outline-none
                    hover:bg-accent
                    focus-visible:ring-[3px] focus-visible:ring-ring/50
                  `, part === item
                    ? 'bg-accent font-medium text-foreground'
                    : `text-muted-foreground`)}
                  onClick={() => {
                    setPart(item);
                    setFieldErrors({});
                  }}
                >
                  <span className="mr-auto">{t(`section_${item}`)}</span>
                  {dirty(item) && (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-1.5 rounded-full bg-foreground"
                      />
                      <span className="sr-only">{t('unsaved')}</span>
                    </>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section
          aria-labelledby="part-title"
          className="flex max-w-4xl min-w-0 flex-col gap-5"
        >
          <div>
            <h2 id="part-title" className="text-base font-semibold">{t(`section_${part}`)}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t(`section_${part}_description`)}</p>
          </div>
          {part === 'template' && <TemplateForm value={working.template} onChange={value => setWorking(current => ({ ...current, template: value }))} />}
          {part === 'address' && (
            <AddressForm
              value={slugInput}
              saved={slug}
              siteDomain={props.siteDomain}
              live={published.on}
              error={fieldErrors.slug}
              onChange={(value) => {
                setNotice(null);
                setSlugInput(value);
              }}
            />
          )}
          {part === 'domain' && (
            <DomainPanel
              domain={props.view.domain}
              available={props.domainsAvailable && props.siteDomain !== null}
              subdomain={slug && props.siteDomain ? siteOrigin(slug, props.siteDomain).replace(/^https?:\/\//, '') : null}
              published={published.on}
              timezone={props.property.timezone}
              locale={locale}
              propertySlug={props.property.propertySlug}
              propertyId={props.property.propertyId}
              calls={props.calls.domain}
            />
          )}
          {part === 'booking' && (
            <BookingForm
              payAtHotel={payAtHotelInput}
              gateways={props.view.gateways}
              gatewaysHref={props.links.gateways}
              onChange={(value) => {
                setNotice(null);
                setPayAtHotelInput(value);
              }}
            />
          )}
          {part === 'hero' && <HeroForm value={working.content.hero} propertyName={props.property.name} tools={tools} onChange={value => setSection('hero', value)} />}
          {part === 'about' && <AboutForm value={working.content.about} tools={tools} onChange={value => setSection('about', value)} />}
          {part === 'rooms' && <RoomsForm value={working.content.rooms} roomTypes={props.view.roomTypes} roomsHref={props.links.rooms} tools={tools} onChange={value => setSection('rooms', value)} />}
          {part === 'gallery' && (
            <GalleryForm
              value={working.content.gallery}
              content={working.content}
              publishedContent={published.content}
              tools={tools}
              storage={props.view.storage}
              removing={removing}
              onRemovePhoto={removePhoto}
              onChange={value => setSection('gallery', value)}
            />
          )}
          {part === 'amenities' && <AmenitiesForm value={working.content.amenities} onChange={value => setSection('amenities', value)} />}
          {part === 'policies' && <PoliciesForm value={working.content.policies} times={{ checkin: props.property.checkinTime, checkout: props.property.checkoutTime }} settingsHref={props.links.settings} onChange={value => setSection('policies', value)} />}
          {part === 'contact' && <ContactForm value={working.content.contact} propertyAddress={props.property.address} errors={fieldErrors} onChange={value => setSection('contact', value)} />}
          {part === 'seo' && <SeoForm value={working.content.seo} propertyName={props.property.name} onChange={value => setSection('seo', value)} />}
          {part !== 'domain' && (
            <div className="flex flex-wrap items-center gap-3 border-t pt-4">
              <Button type="button" disabled={!dirty(part)} pending={pending && dirty(part)} onClick={save}>{part === 'address' ? t('address_save') : part === 'booking' ? t('booking_save') : t('save')}</Button>
              {dirty(part) && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    setFieldErrors({});
                    if (part === 'address') {
                      setSlugInput(slug ?? '');
                    } else if (part === 'booking') {
                      setPayAtHotelInput(payAtHotel);
                    } else {
                      setWorking(current => (part === 'template' ? { ...current, template: saved.template } : { ...current, content: { ...current.content, [part]: saved.content[part] } }));
                    }
                  }}
                >
                  {t('discard')}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>

      <input
        ref={fileRef}
        type="file"
        multiple
        accept={PHOTO_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = '';
          if (files.length > 0) {
            void uploadFiles(files);
          }
        }}
      />
    </div>
  );
}
