import type { ImageRef, SiteLanguage } from '../../content';
import type { SiteData, SiteRoom } from '../../site';
import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { pick } from '../../content';
import { siteAddress } from '../../site';
import { hasPhoto, mainAction, wrap } from './siteHelpers';

// The pieces the three templates share (Unit 10.1). Server components without hooks beyond translations, so a
// site is plain HTML and CSS: no script to download on a slow line. Every section leaves itself out when the
// content gives it nothing to show; the hotel's name, address, times and live room types are always there.

export function SiteButton(props: { href: string; children: React.ReactNode; variant?: 'solid' | 'line'; className?: string }) {
  return (
    <a
      href={props.href}
      className={cn(
        `
          inline-flex min-h-11 items-center justify-center px-6 text-base
          font-medium transition-[background-color,color,transform] duration-150
          ease-out
          focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-(--site-focus)
          active:scale-[0.98]
        `,
        props.variant === 'line'
          ? `
            border border-(--site-ink) text-(--site-ink)
            hover:bg-(--site-ink) hover:text-(--site-ground)
          `
          : `
            bg-(--site-accent) text-(--site-on-accent)
            hover:bg-(--site-ink)
          `,
        props.className,
      )}
    >
      {props.children}
    </a>
  );
}

/** A text link with the underline drawn on hover. */
export function SiteLink(props: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a
      href={props.href}
      className={cn(
        `
          underline decoration-(--site-line) decoration-1 underline-offset-4
          transition-[text-decoration-color] duration-150
          hover:decoration-(--site-ink)
          focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-(--site-focus)
        `,
        props.className,
      )}
    >
      {props.children}
    </a>
  );
}

/**
 * One of the library's photographs, filling the frame its parent draws (square corners, the ratio set by the
 * parent). Two sizes, so a phone downloads the small copy. Null when the photo is gone from the library.
 */
export function Photo(props: { data: SiteData; image: ImageRef | null; sizes: string; priority?: boolean; className?: string }) {
  const photo = props.image && props.data.photos[props.image.mediaId];
  if (!props.image || !photo) {
    return null;
  }
  const base = `${props.data.photoBase}/${props.image.mediaId}`;
  return (
    // eslint-disable-next-line next/no-img-element -- already resized on upload (two WebP copies); next/image would resize again
    <img
      src={`${base}/large`}
      srcSet={`${base}/small ${photo.smallWidth}w, ${base}/large ${photo.width}w`}
      sizes={props.sizes}
      width={photo.width}
      height={photo.height}
      alt={pick(props.image.alt, props.data.language)}
      loading={props.priority ? 'eager' : 'lazy'}
      fetchPriority={props.priority ? 'high' : undefined}
      decoding="async"
      className={cn('size-full object-cover', props.className)}
    />
  );
}

export function SiteHeader(props: {
  data: SiteData;
  sections: { id: string; label: string }[];
  /** On a page other than the home page: where the name and the section links go. */
  homeHref?: string;
  /** False on the page the main action leads to. */
  action?: boolean;
}) {
  const t = useTranslations('Website');
  const action = mainAction(props.data, t);
  const home = props.homeHref ?? '';
  const other: SiteLanguage = props.data.language === 'en' ? 'ne' : 'en';
  return (
    <header className="
      sticky top-0 z-10 border-b border-(--site-line) bg-(--site-ground)
    "
    >
      <a
        href="#main"
        className="
          sr-only
          focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-20
          focus:bg-(--site-ink) focus:px-4 focus:py-2 focus:text-(--site-ground)
        "
      >
        {t('skip')}
      </a>
      <div className={cn(wrap, 'flex h-16 items-center gap-6')}>
        <a
          href={props.homeHref ?? '#top'}
          className="
            mr-auto truncate site-display text-xl/tight text-(--site-ink)
          "
        >
          {props.data.property.name}
        </a>
        <nav
          aria-label={t('nav_label')}
          className="
            hidden items-center gap-6 text-sm
            lg:flex
          "
        >
          {props.sections.map(section => (
            <SiteLink
              key={section.id}
              href={`${home}#${section.id}`}
              className="
                no-underline
                hover:underline
              "
            >
              {section.label}
            </SiteLink>
          ))}
        </nav>
        <a
          href={props.data.languageHrefs[other]}
          hrefLang={other}
          lang={other}
          className="
            inline-flex min-h-11 items-center text-sm text-(--site-muted)
            underline-offset-4
            hover:text-(--site-ink) hover:underline
          "
        >
          {t(`language_${other}`)}
        </a>
        {props.action !== false && (
          <SiteButton
            href={action.href}
            className="
              hidden min-h-10 px-4 text-sm
              sm:inline-flex
            "
          >
            {action.label}
          </SiteButton>
        )}
      </div>
    </header>
  );
}

export function SectionHeading(props: { id?: string; children: React.ReactNode; className?: string }) {
  return (
    <h2
      id={props.id}
      className={cn(`
        site-display text-3xl/tight text-(--site-ink)
        md:text-[2.5rem]/[1.15]
      `, props.className)}
    >
      {props.children}
    </h2>
  );
}

/** A room's photo, name, how many it sleeps, its text and a way to ask about it. */
export function RoomCard(props: { data: SiteData; room: SiteRoom; sizes: string; layout: 'card' | 'row' }) {
  const t = useTranslations('Website');
  const description = pick(props.room.description, props.data.language);
  const photo = hasPhoto(props.data, props.room.image);
  const { email, phone } = props.data.content.contact;
  const ask = email
    ? `mailto:${email}?subject=${encodeURIComponent(props.room.name)}`
    : phone ? `tel:${phone.replace(/[^\d+]/g, '')}` : null;
  return (
    <article
      className={cn(
        props.layout === 'row' && photo && `
          grid gap-6
          md:grid-cols-12 md:items-center md:gap-10
        `,
        props.layout === 'card' && 'flex flex-col gap-4',
      )}
    >
      {photo && (
        <div className={cn('aspect-4/3 overflow-hidden bg-(--site-alt)', props.layout === 'row' && `
          md:col-span-7
        `)}
        >
          <Photo data={props.data} image={props.room.image} sizes={props.sizes} />
        </div>
      )}
      <div className={cn('flex flex-col gap-2', props.layout === 'row' && photo && `
        md:col-span-5
      `)}
      >
        <h3 className="site-display text-2xl/tight text-(--site-ink)">{props.room.name}</h3>
        <p className="text-base/6 text-(--site-muted)">{t('sleeps', { count: props.room.maxOccupancy })}</p>
        {description && (
          <p className="
            max-w-prose text-base/7 whitespace-pre-line text-(--site-ink)
          "
          >
            {description}
          </p>
        )}
        {ask && <SiteLink href={ask} className="mt-1 self-start text-base">{t('room_ask')}</SiteLink>}
      </div>
    </article>
  );
}

/** A list's heading: a section's own h2, or an h3 inside another section. */
function ListHeading(props: { level?: 2 | 3; children: React.ReactNode }) {
  return props.level === 2
    ? <SectionHeading>{props.children}</SectionHeading>
    : <h3 className="site-display text-2xl/tight text-(--site-ink)">{props.children}</h3>;
}

/** Amenities as a ruled two-column list: words, no icon cards. */
export function AmenityList(props: { data: SiteData; className?: string; level?: 2 | 3 }) {
  const t = useTranslations('Website');
  if (props.data.content.amenities.length === 0) {
    return null;
  }
  return (
    <div className={props.className}>
      <ListHeading level={props.level}>{t('amenities_title')}</ListHeading>
      <ul
        className="
          mt-5 grid border-t border-(--site-line)
          sm:grid-cols-2 sm:gap-x-8
        "
      >
        {props.data.content.amenities.map(amenity => (
          <li
            key={amenity}
            className="
              border-b border-(--site-line) py-3 text-base/6 text-(--site-ink)
            "
          >
            {t(`amenity_${amenity}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Check-in and check-out (always: they are the property's own), then each policy the hotel wrote. */
export function PolicyList(props: { data: SiteData; className?: string; level?: 2 | 3 }) {
  const t = useTranslations('Website');
  const { policies } = props.data.content;
  const rows = [
    { label: t('check_in'), value: t('check_in_from', { time: props.data.property.checkinTime }) },
    { label: t('check_out'), value: t('check_out_until', { time: props.data.property.checkoutTime }) },
    ...(['cancellation', 'children', 'pets', 'other'] as const)
      .map(key => ({ label: t(`policy_${key}`), value: pick(policies[key], props.data.language) }))
      .filter(row => row.value),
  ];
  return (
    <div className={props.className}>
      <ListHeading level={props.level}>{t('policies_title')}</ListHeading>
      <dl className="mt-5 border-t border-(--site-line)">
        {rows.map(row => (
          <div
            key={row.label}
            className="
              grid gap-1 border-b border-(--site-line) py-3
              sm:grid-cols-[10rem_1fr] sm:gap-6
            "
          >
            <dt className="text-base/6 text-(--site-muted)">{row.label}</dt>
            <dd className="text-base/6 whitespace-pre-line text-(--site-ink)">{row.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** The address, linked to a map search, and how to reach the hotel. */
export function ContactBlock(props: { data: SiteData; className?: string; large?: boolean }) {
  const t = useTranslations('Website');
  const lines = siteAddress(props.data.content, props.data.property.address, props.data.language);
  const { phone, email } = props.data.content.contact;
  const map = lines.length > 0
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([props.data.property.name, ...lines].join(', '))}`
    : null;
  return (
    <div className={cn('flex flex-col gap-5', props.className)}>
      {lines.length > 0 && (
        <address className={cn('not-italic', props.large
          ? `
            site-display text-3xl/tight text-(--site-ink)
            md:text-5xl/[1.08]
          `
          : `text-lg/7 text-(--site-ink)`)}
        >
          {map
            ? (
                <a
                  href={map}
                  className="
                    decoration-(--site-line) decoration-1
                    underline-offset-[0.2em]
                    hover:underline
                  "
                >
                  {lines.map(line => <span key={line} className="block">{line}</span>)}
                </a>
              )
            : lines.map(line => <span key={line} className="block">{line}</span>)}
        </address>
      )}
      {(phone || email) && (
        <ul className="flex flex-col gap-2 text-base/6">
          {phone && (
            <li>
              <span className="text-(--site-muted)">{t('phone')}</span>
              {' '}
              <SiteLink
                href={`tel:${phone.replace(/[^\d+]/g, '')}`}
                className="tabular-nums"
              >
                {phone}
              </SiteLink>
            </li>
          )}
          {email && (
            <li>
              <span className="text-(--site-muted)">{t('email')}</span>
              {' '}
              <SiteLink href={`mailto:${email}`}>{email}</SiteLink>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

export function SiteFooter(props: { data: SiteData }) {
  const t = useTranslations('Website');
  const other: SiteLanguage = props.data.language === 'en' ? 'ne' : 'en';
  return (
    <footer className="border-t border-(--site-line)">
      <div
        className={cn(wrap, `
          flex flex-col gap-3 py-10 text-sm text-(--site-muted)
          sm:flex-row sm:items-center sm:justify-between
        `)}
      >
        <p>{t('footer_name', { name: props.data.property.name, year: new Date().getFullYear() })}</p>
        <a
          href={props.data.languageHrefs[other]}
          hrefLang={other}
          lang={other}
          className="
            inline-flex min-h-11 items-center
            hover:text-(--site-ink)
          "
        >
          {t(`language_${other}`)}
        </a>
      </div>
    </footer>
  );
}

/** The site's root: its template's world, the brand colour as the accent, and the language. */
export function SiteRoot(props: { data: SiteData; children: React.ReactNode }) {
  return (
    <div
      id="top"
      data-site-template={props.data.template}
      lang={props.data.language}
      style={{ '--site-accent': props.data.brandColor ?? 'var(--site-ink)' } as React.CSSProperties}
      className="
        min-h-dvh bg-(--site-ground) font-(family-name:--site-body)
        text-(--site-ink) antialiased
        selection:bg-(--site-ink) selection:text-(--site-ground)
      "
    >
      {props.children}
    </div>
  );
}
